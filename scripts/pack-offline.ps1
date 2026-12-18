# ============================================================================
# 3D-DataCenter 离线部署包生成脚本
#
# 在线机器上执行：.\scripts\pack-offline.ps1
# 生成产物到：dist-offline/
# ============================================================================
[CmdletBinding()]
param(
  [string]$OutDir = "dist-offline",
  [switch]$SkipOllamaPull = $false,
  [switch]$SkipBuild = $false
)

$ErrorActionPreference = "Stop"
chcp 65001 > $null 2>&1   # Force UTF-8 console for Chinese chars
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
Set-Location $ProjectRoot

function Write-Step($msg) { Write-Host "" -NoNewline; Write-Host "[STEP] $msg" -ForegroundColor Yellow }
function Write-OK($msg) { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Info($msg) { Write-Host "  [INFO] $msg" -ForegroundColor Gray }

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  3D-DataCenter 离线部署包生成器" -ForegroundColor Cyan
Write-Host "  Project : $ProjectRoot" -ForegroundColor DarkGray
Write-Host "  Output  : $OutDir" -ForegroundColor DarkGray
Write-Host "============================================" -ForegroundColor Cyan

# ---------- 1. 目录 ----------
Write-Step "1/7  准备目录结构..."
$null = New-Item -ItemType Directory -Path "$OutDir\images" -Force
$null = New-Item -ItemType Directory -Path "$OutDir\db-sql" -Force
$null = New-Item -ItemType Directory -Path "$OutDir\compose" -Force
Write-OK "目录就绪"

# ---------- 2. 构建自镜像 ----------
Write-Step "2/7  构建 3d-datacenter 镜像..."
if (-not $SkipBuild) {
  if (-not (Test-Path "dist\index.html")) {
    Write-Info "dist/ 不存在，先 npm run build ..."
    npm.cmd run build 2>&1 | Select-Object -Last 1
  }
  docker build -f Dockerfile.fast -t 3d-datacenter:local . 2>&1 | Select-Object -Last 1
} else {
  Write-Info "跳过构建 (-SkipBuild)"
}
Write-OK "3d-datacenter:local 就绪"

# ---------- 3. 拉取 + save 镜像 ----------
$images = @(
  @{ name = "3d-datacenter:local"; saveName = "3d-datacenter.tar" },
  @{ name = "mysql:8.0";             saveName = "mysql-8.0.tar" },
  @{ name = "itop:patched";          saveName = "itop-patched.tar" },
  @{ name = "victoriametrics/victoria-metrics:v1.102.1"; saveName = "victoria-metrics.tar" },
  @{ name = "ollama/ollama:latest";  saveName = "ollama.tar" }
)

Write-Step "3/7  拉取 + 保存 Docker 镜像 (共 $($images.Count) 个)..."
foreach ($img in $images) {
  $tarPath = "$OutDir\images\$($img.saveName)"

  if ((Test-Path $tarPath) -and ((Get-Item $tarPath).Length -gt 10MB)) {
    Write-OK "已存在  $($img.saveName)  ($([math]::Round((Get-Item $tarPath).Length/1GB, 2)) GB)"
    continue
  }

  if ($img.name -eq "ollama/ollama:latest" -and $SkipOllamaPull) {
    Write-Info "跳过 ollama pull (-SkipOllamaPull)"
    continue
  }

  $hasLocal = docker images --filter "reference=$($img.name)" --format "{{.ID}}" 2>$null
  if (-not $hasLocal) {
    Write-Info "pull $($img.name) ..."
    docker pull $img.name 2>&1 | Select-Object -Last 1
  }

  Write-Info "docker save -o $($img.saveName) $($img.name)"
  docker save -o $tarPath $img.name
  $sizeGB = [math]::Round((Get-Item $tarPath).Length / 1GB, 2)
  Write-OK "保存   $($img.saveName)  ($sizeGB GB)"
}

# ---------- 4. SQL ----------
Write-Step "4/7  拷贝数据库迁移脚本..."
$sqlFiles = Get-ChildItem -Path "server\ops\sql" -Filter "*.sql" -File -ErrorAction SilentlyContinue
foreach ($f in $sqlFiles) { Copy-Item $f.FullName "$OutDir\db-sql\" -Force }
Write-OK "$($sqlFiles.Count) 个 SQL 文件"

# ---------- 5. 离线 compose ----------
Write-Step "5/7  生成离线 docker-compose.offline.yml ..."
$compose = @"
services:

  3d-datacenter:
    image: 3d-datacenter:local
    container_name: 3d-datacenter
    ports:
      - "8000:8000"
    restart: unless-stopped
    depends_on:
      - itop-db
    environment:
      - ITOP_BASE_URL=http://itop:80
      - NODE_ENV=production
    networks: [agent-net]

  itop:
    image: itop:patched
    container_name: itop
    ports:
      - "8080:80"
    restart: unless-stopped
    depends_on:
      - itop-db
    environment:
      - DB_HOST=itop-db
      - DB_USER=itop
      - DB_PASS=itop_pass_2026
      - DB_NAME=itop
    volumes:
      - itop-data:/var/www/html
    networks: [agent-net]

  itop-db:
    image: mysql:8.0
    container_name: itop-db
    ports:
      - "3306:3306"
    restart: unless-stopped
    command: --default-authentication-plugin=mysql_native_password --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
    environment:
      - MYSQL_ROOT_PASSWORD=root_pass_2026
      - MYSQL_DATABASE=itop
      - MYSQL_USER=itop
      - MYSQL_PASSWORD=itop_pass_2026
    volumes:
      - itop-db-data:/var/lib/mysql
      - ./db-sql:/docker-entrypoint-initdb.d
    networks: [agent-net]

  ollama:
    image: ollama/ollama:latest
    container_name: ollama
    ports:
      - "11434:11434"
    restart: unless-stopped
    volumes:
      - ollama-data:/root/.ollama
    environment:
      - OLLAMA_HOST=0.0.0.0:11434
    networks: [agent-net]

  victoria-metrics:
    image: victoriametrics/victoria-metrics:v1.102.1
    container_name: victoria-metrics
    ports:
      - "8428:8428"
    restart: unless-stopped
    command: -storageDataPath=/storage -retentionPeriod=1y
    volumes:
      - vm-data:/storage
    networks: [agent-net]

networks:
  agent-net:
    driver: bridge

volumes:
  itop-data:
  itop-db-data:
  ollama-data:
  vm-data:
"@
[System.IO.File]::WriteAllText("$OutDir\compose\docker-compose.offline.yml", $compose, (New-Object System.Text.UTF8Encoding $true))
Write-OK "docker-compose.offline.yml"

# ---------- 6. 安装脚本 ----------
Write-Step "6/7  生成目标机器 install-offline.ps1 ..."
$install = @"
param([switch]`$SkipPullOllamaModel=`$false)
`$ErrorActionPreference = "Stop"
`$root = Split-Path -Parent `$MyInvocation.MyCommand.Path

Write-Host ""
Write-Host "[INSTALL] 3D-DataCenter 离线安装" -ForegroundColor Cyan

Write-Host "[1/3] 导入 Docker 镜像 ..." -ForegroundColor Yellow
Get-ChildItem -Path "`$root\images" -Filter "*.tar" -File | ForEach-Object {
  Write-Host "  docker load -i `"`$(`$_.Name)`""
  docker load -i `$_.FullName 2>&1 | Select-Object -Last 1
}

Write-Host ""
Write-Host "[2/3] 启动服务集群 ..." -ForegroundColor Yellow
docker compose -f "`$root\compose\docker-compose.offline.yml" up -d

Write-Host ""
Write-Host "[3/3] Ollama 模型 ..." -ForegroundColor Yellow
if (-not `$SkipPullOllamaModel) {
  Write-Host "  docker exec ollama ollama pull qwen2.5:7b  (需联网)"
  docker exec ollama ollama pull qwen2.5:7b
} else {
  Write-Host "  已跳过 - 请用 docker cp 把提前备份的模型拷进 ollama:/root/.ollama" -ForegroundColor DarkYellow
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  INSTALL DONE" -ForegroundColor Green
Write-Host "  3D-DataCenter : http://localhost:8000   admin/ant.design" -ForegroundColor Cyan
Write-Host "  iTop          : http://localhost:8080   admin/admin" -ForegroundColor Cyan
Write-Host "  VictoriaMetrics: http://localhost:8428" -ForegroundColor Cyan
Write-Host "  Ollama API    : http://localhost:11434/api/tags" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Green
"@
[System.IO.File]::WriteAllText("$OutDir\install-offline.ps1", $install, (New-Object System.Text.UTF8Encoding $true))
Write-OK "install-offline.ps1"

# ---------- 7. README ----------
Write-Step "7/7  生成 README.md ..."
$readme = @"
# 3D-DataCenter 离线部署包

## Contents

```
dist-offline/
├── images/              Docker image tarballs
├── db-sql/              Database migration SQLs (001-035+)
├── compose/
│   └── docker-compose.offline.yml
├── install-offline.ps1  One-click installer for target machine
└── README.md            This file
```

## Target Machine Requirements

| Item            | Minimum              | Recommended          |
|-----------------|----------------------|----------------------|
| OS              | Win10 Pro / Server2019 | Win11 / Server2022 |
| CPU             | 4 cores              | 8+ cores             |
| RAM             | 16 GB                | 32 GB+               |
| Disk            | 40 GB free           | 100 GB SSD           |
| Docker          | Desktop v4.x         | v4.27+               |

Ollama models require ~4GB per model download (qwen2.5:7b). Without internet, backup models on a connected machine and restore with docker cp.

## Quick Install

```powershell
cd C:\path\to\dist-offline
powershell -ExecutionPolicy Bypass -File .\install-offline.ps1
```

Or manually:

```powershell
# Load images
Get-ChildItem .\images\*.tar | ForEach-Object { docker load -i `$_.FullName }

# Start all services
docker compose -f .\compose\docker-compose.offline.yml up -d

# Ollama model (needs internet, see below for offline)
docker exec ollama ollama pull qwen2.5:7b
```

## Access URLs

| Service          | URL                           | Default Creds   |
|------------------|-------------------------------|-----------------|
| 3D-DataCenter    | http://localhost:8000         | admin / ant.design |
| iTop ITSM        | http://localhost:8080         | admin / admin   |
| VictoriaMetrics  | http://localhost:8428         | -               |
| Ollama API       | http://localhost:11434/api/tags | -            |

## Ollama Offline Model Copy

On a **connected** machine:
```powershell
docker run --name ollama_backup ollama/ollama:latest
docker exec ollama_backup ollama pull qwen2.5:7b
docker cp ollama_backup:/root/.ollama ./ollama-models-backup
docker rm -f ollama_backup
```

Copy `ollama-models-backup/` to the offline machine, then:
```powershell
docker compose -f compose/docker-compose.offline.yml up -d ollama
docker cp ./ollama-models-backup/. ollama:/root/.ollama
docker restart ollama
docker exec ollama ollama list   # should show qwen2.5:7b
```

## Maintenance

```powershell
# Status
docker compose -f compose/docker-compose.offline.yml ps

# Logs
docker compose -f compose/docker-compose.offline.yml logs -f 3d-datacenter

# Restart single service
docker compose -f compose/docker-compose.offline.yml restart 3d-datacenter

# Full teardown (deletes volumes)
docker compose -f compose/docker-compose.offline.yml down -v
```

## Default Passwords (CHANGE BEFORE PRODUCTION!)

| Purpose                | Credentials              |
|------------------------|--------------------------|
| iTop admin             | admin / admin            |
| MySQL root             | root_pass_2026           |
| MySQL itop user        | itop / itop_pass_2026    |
| 3D-DataCenter admin    | admin / ant.design       |

Edit `compose/docker-compose.offline.yml` environment block to change.
"@
[System.IO.File]::WriteAllText("$OutDir\README.md", $readme, (New-Object System.Text.UTF8Encoding $true))
Write-OK "README.md"

# ---------- 汇总 ----------
Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  DONE!  Offline package ready." -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

$files = Get-ChildItem $OutDir -Recurse -File
$totalGB = [math]::Round((($files | Measure-Object Length -Sum).Sum / 1GB), 2)
Write-Host ("  Files: {0}   Total: {1} GB" -f $files.Count, $totalGB) -ForegroundColor Yellow
Write-Host ""
Write-Host ("  Copy entire '{0}' folder to target machine, then run:" -f $OutDir) -ForegroundColor Cyan
Write-Host "    cd $OutDir" -ForegroundColor DarkGray
Write-Host "    .\install-offline.ps1" -ForegroundColor DarkGray
Write-Host ""



