@echo off
setlocal EnableExtensions
title AI Digital Twin Data Center - Build Offline Package
cd /d "%~dp0"

echo ============================================================
echo   Build Offline Deployment Package (run on an ONLINE machine)
echo   Output: offline\images
echo ------------------------------------------------------------
echo   Fast path: set FAST_BUILD=1 to reuse a local frontend build
echo              (requires local Node.js + dependencies, ~1-2 min
echo              instead of a full in-image build).
echo   Incremental: source stamp skips stale checks, unchanged
echo              images reuse existing tars (no repeated export).
echo   AI stack  : set WITH_AI=1 to also package OpenMAIC + Ollama
echo              + Postgres AI runtime (lightweight, ~2.4 GB extra).
echo              WITH_AI_OLLAMA=1 also exports Ollama image
echo              (adds ~8.5 GB, recommended only when the offline
echo               machine has no network access to pull Ollama).
echo ============================================================
echo.

where docker >nul 2>&1
if errorlevel 1 (
  echo [ERROR] docker command not found. Install Docker Desktop first.
  pause
  exit /b 1
)
docker info >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Docker engine is not running. Start Docker Desktop first.
  pause
  exit /b 1
)

if not exist "offline\images" mkdir "offline\images"

REM ---------- 0. Preflight: disk space + seed assets ----------
powershell -NoProfile -Command "$d = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -eq (Get-Item 'offline').PSDrive.Root }; if ($d -and $d.Free -lt 3GB) { Write-Host ('[ERROR] Free disk space ' + [math]::Round($d.Free/1GB,1) + ' GB, need >= 3 GB to export images.'); exit 1 } else { exit 0 }"
if errorlevel 1 (
  pause
  exit /b 1
)
echo [OK] Disk space is sufficient for image export.
if not exist "offline\seed\itop.sql" echo [WARN] offline\seed\itop.sql is missing - first-run iTop data import will be skipped.
if not exist "offline\seed\config-itop.php" echo [WARN] offline\seed\config-itop.php is missing - iTop site configuration will be skipped.
echo.

REM ---------- 0.1 Source stamp: stale-image detection + incremental packaging ----------
set "LOCAL_STAMP="
if exist "scripts\source-stamp.ps1" (
  for /f "delims=" %%s in ('powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\source-stamp.ps1" 2^>nul') do set "LOCAL_STAMP=%%s"
)
if not defined LOCAL_STAMP set "LOCAL_STAMP=unknown"
echo [OK] Source stamp: %LOCAL_STAMP%
echo.

REM ---------- 1. Web application image ----------
REM FORCE_BUILD=1 forces a rebuild; WITH_TEST_IMAGE=1 also builds and exports the integration test image.
REM WITH_VM=1 also pulls and exports the optional VictoriaMetrics image (profile: metrics).
REM NPM_REGISTRY overrides the build-time npm registry (default: registry.npmjs.org).
if not defined NPM_REGISTRY set "NPM_REGISTRY=https://registry.npmjs.org/"
if not defined NODE_BASE set "NODE_BASE=docker.m.daocloud.io/library/node:20-alpine"
docker image inspect 3d-datacenter:local >nul 2>&1
if errorlevel 1 goto front_build
if /i "%FORCE_BUILD%"=="1" goto front_build
call :check_web_image
if not errorlevel 1 goto front_ready
echo [WARN] Existing 3d-datacenter:local is outdated, rebuilding...
:front_build
if /i "%FAST_BUILD%"=="1" goto front_fast_build
echo [INFO] Building image 3d-datacenter:local (first build takes a while)...
echo [INFO] npm registry: %NPM_REGISTRY%
REM --target runtime is required: the Dockerfile's last stage is the test image.
docker build --target runtime --build-arg NODE_BASE=%NODE_BASE% --build-arg NPM_REGISTRY=%NPM_REGISTRY% --build-arg SOURCE_STAMP=%LOCAL_STAMP% -t 3d-datacenter:local .
if errorlevel 1 (
  echo [ERROR] Failed to build the web application image.
  pause
  exit /b 1
)
goto front_ready

:front_fast_build
REM Fast path: build the frontend on this machine, then package a runtime-only image.
REM Produces the same runtime layout as the regular build but skips in-image yarn/build.
echo [INFO] FAST_BUILD=1: local frontend build + runtime-only packaging...
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] FAST_BUILD=1 requires local Node.js. Unset FAST_BUILD to build inside Docker.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo [ERROR] FAST_BUILD=1 requires local dependencies. Run yarn install first, or unset FAST_BUILD.
  pause
  exit /b 1
)
call :build_local_artifacts
if errorlevel 1 (
  echo [ERROR] Local frontend build failed. Fix the errors above, or unset FAST_BUILD.
  pause
  exit /b 1
)
docker build -f Dockerfile.fast --build-arg NODE_BASE=%NODE_BASE% --build-arg SOURCE_STAMP=%LOCAL_STAMP% -t 3d-datacenter:local .
if errorlevel 1 (
  echo [ERROR] Failed to package the fast web application image.
  pause
  exit /b 1
)
:front_ready
call :check_web_image
if errorlevel 1 (
  echo [ERROR] 3d-datacenter:local is missing governance / smart-ops / power / algorithm / technology / IDC-resource / platform files.
  echo         Or the image was built from older sources ^(source stamp mismatch^).
  echo         Check dist pages ^(governance, ops, power, algorithm, tech, idc, network, layout, 3D, monitor^),
  echo         mock-dist\mock-bundle.cjs, server modules, SQL migrations, server\logger.js and server\diagnose.js.
  echo         Rebuild it with FORCE_BUILD=1 before exporting.
  pause
  exit /b 1
)
echo [OK] Web image contains governance + smart-ops + power + algorithm + technology + IDC-resource + platform (logger/diagnose) files.

REM Optional offline asset self-check (only when node is available on the packaging machine).
where node >nul 2>&1
if errorlevel 1 goto offline_check_done
if not exist "scripts\check-offline-assets.mjs" goto offline_check_done
echo [INFO] Running offline asset self-check (scripts\check-offline-assets.mjs)...
node scripts\check-offline-assets.mjs
if errorlevel 1 echo [WARN] Offline asset self-check reported issues above. Review them before distributing.
:offline_check_done

REM ---------- 2. iTop image ----------
docker image inspect itop:patched >nul 2>&1
if not errorlevel 1 goto itop_ready
docker image inspect itop:latest >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Base image itop:latest is missing. Load the iTop base image first.
  pause
  exit /b 1
)
echo [INFO] Building iTop patched image itop:patched...
docker build -t itop:patched .\docker\itop
if errorlevel 1 (
  echo [ERROR] Failed to build the iTop image.
  pause
  exit /b 1
)
:itop_ready

REM ---------- 3. MySQL image ----------
docker image inspect mysql:8.0 >nul 2>&1
if not errorlevel 1 goto mysql_ready
echo [INFO] Pulling MySQL 8.0 image...
docker pull mysql:8.0
if errorlevel 1 (
  echo [ERROR] Failed to pull the MySQL image.
  pause
  exit /b 1
)
:mysql_ready

REM ---------- 3.1 AI stack: OpenMAIC + Ollama + Postgres ----------
set "AI_STACK="
if /i "%WITH_AI%"=="1" set "AI_STACK=1"
if defined AI_STACK (
  echo.
  echo ============================================================
  echo   AI 智能体运行时栈（WITH_AI=1）
  echo ------------------------------------------------------------
  echo [INFO] Checking OpenMAIC offline image...
  docker image inspect openmaic:local >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] openmaic:local image missing.
    echo         Build it first or load the offline tar:
    echo         docker load -i offline\images\openmaic-local.tar
    pause
    exit /b 1
  )
  call :save_image openmaic:local "offline\images\openmaic-local.tar"
  if errorlevel 1 goto save_failed

  echo [INFO] Checking Postgres 16 image for AI agent DB...
  docker image inspect postgres:16 >nul 2>&1
  if errorlevel 1 (
    echo [INFO] Pulling postgres:16 ...
    docker pull postgres:16
    if errorlevel 1 goto save_failed
  )
  call :save_image postgres:16 "offline\images\postgres-16.tar"
  if errorlevel 1 goto save_failed

  if /i "%WITH_AI_OLLAMA%"=="1" goto ai_ollama_export
  echo [INFO] Skipping Ollama image ^(default, ~8.5 GB^).
  echo        Set WITH_AI_OLLAMA=1 to export it too.
  echo        Ollama pulls fast from domestic mirrors (DaoCloud/1ms.run).
  goto ai_stack_done
  :ai_ollama_export
  echo [INFO] Checking Ollama image...
  docker image inspect ollama/ollama:latest >nul 2>&1
  if errorlevel 1 (
    echo [INFO] Pulling ollama/ollama:latest from DaoCloud mirror...
    docker pull docker.m.daocloud.io/ollama/ollama:latest
    if errorlevel 1 goto save_failed
    docker tag docker.m.daocloud.io/ollama/ollama:latest ollama/ollama:latest
  )
  call :save_image ollama/ollama:latest "offline\images\ollama-latest.tar"
  if errorlevel 1 goto save_failed
  echo [INFO] NOTE: Ollama model (qwen2.5-coder:3b, ~1.9 GB) is NOT exported.
  echo        First launch on the offline machine pulls it from Ollama Hub.
  echo        Pre-pull model on offline machine:
  echo          docker exec ollama ollama pull qwen2.5-coder:3b
  :ai_stack_done
  echo [OK] AI stack packaged.
  echo.
)

REM ---------- 3.2 Optional: real-MySQL integration test image ----------
set "EXPORT_TEST="
if /i not "%WITH_TEST_IMAGE%"=="1" (
  echo [INFO] Test image not included ^(set WITH_TEST_IMAGE=1 to build and export it^).
  goto test_ready
)
docker image inspect 3d-datacenter:test >nul 2>&1
if not errorlevel 1 if /i not "%FORCE_BUILD%"=="1" goto test_export
echo [INFO] Building test image 3d-datacenter:test (includes dev dependencies)...
docker compose --profile test build 3d-datacenter-test
if errorlevel 1 (
  echo [ERROR] Failed to build the integration test image.
  pause
  exit /b 1
)
:test_export
docker image inspect 3d-datacenter:test >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Test image 3d-datacenter:test is unavailable after build.
  pause
  exit /b 1
)
set "EXPORT_TEST=1"
:test_ready

REM ---------- 4. Export images (unchanged images reuse their existing tar) ----------
echo.
call :save_image 3d-datacenter:local "offline\images\3d-datacenter.tar"
if errorlevel 1 goto save_failed

call :save_image itop:patched "offline\images\itop-patched.tar"
if errorlevel 1 goto save_failed

call :save_image mysql:8.0 "offline\images\mysql-8.0.tar"
if errorlevel 1 goto save_failed

if not defined EXPORT_TEST goto vm_image
call :save_image 3d-datacenter:test "offline\images\3d-datacenter-test.tar"
if errorlevel 1 goto save_failed

:vm_image
REM VictoriaMetrics: default export now (metrics optional, image is small ~10MB).
REM Set WITH_VM=0 to skip.
if /i "%WITH_VM%"=="0" goto save_done
docker image inspect victoriametrics/victoria-metrics:v1.102.1 >nul 2>&1
if not errorlevel 1 goto vm_pull_done
echo [INFO] Pulling victoriametrics/victoria-metrics:v1.102.1 ...
docker pull victoriametrics/victoria-metrics:v1.102.1
if errorlevel 1 goto save_failed
:vm_pull_done
call :save_image victoriametrics/victoria-metrics:v1.102.1 "offline\images\victoriametrics.tar"
if errorlevel 1 goto save_failed

:save_done
echo.
echo [INFO] Verifying exported image archives...
powershell -NoProfile -Command "$bad = 0; Get-ChildItem -LiteralPath 'offline\images' -Filter '*.tar' | ForEach-Object { if ($_.Length -lt 10MB) { Write-Host ('[ERROR] ' + $_.Name + ' is too small: ' + $_.Length + ' bytes'); $bad++ } }; if ($bad -gt 0) { exit 1 } else { Write-Host '[OK] Image archives are complete.'; exit 0 }"
if errorlevel 1 goto save_failed

echo.
echo [INFO] Writing SHA256SUMS.txt ...
powershell -NoProfile -Command "$files = Get-ChildItem -LiteralPath 'offline\images' -Filter '*.tar'; $lines = @(); foreach ($f in $files) { $h = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash; $lines += ($h + '  ' + $f.Name) }; if ($lines.Count -eq 0) { exit 3 }; Set-Content -LiteralPath 'offline\images\SHA256SUMS.txt' -Value $lines -Encoding ASCII"
if errorlevel 1 (
  echo [WARN] Failed to write SHA256SUMS.txt. Continue without checksums.
) else (
  echo [OK] SHA256SUMS.txt generated.
)

echo.
echo [INFO] Writing offline\manifest.json ...
powershell -NoProfile -Command "$items = @(@{tag='3d-datacenter:local';file='3d-datacenter.tar'},@{tag='itop:patched';file='itop-patched.tar'},@{tag='mysql:8.0';file='mysql-8.0.tar'}); if (Test-Path 'offline\images\3d-datacenter-test.tar') { $items += @{tag='3d-datacenter:test';file='3d-datacenter-test.tar'} }; if (Test-Path 'offline\images\victoriametrics.tar') { $items += @{tag='victoriametrics/victoria-metrics:v1.102.1';file='victoriametrics.tar'} }; if (Test-Path 'offline\images\openmaic-local.tar') { $items += @{tag='openmaic:local';file='openmaic-local.tar'} }; if (Test-Path 'offline\images\postgres-16.tar') { $items += @{tag='postgres:16';file='postgres-16.tar'} }; if (Test-Path 'offline\images\ollama-latest.tar') { $items += @{tag='ollama/ollama:latest';file='ollama-latest.tar'} }; $images = @(); foreach ($it in $items) { $p = Join-Path 'offline\images' $it.file; if (-not (Test-Path $p)) { continue }; $id = ''; $created = ''; $raw = docker image inspect --format '{{.Id}}|{{.Created}}' $it.tag 2>$null; if ($LASTEXITCODE -eq 0 -and $raw) { $parts = $raw -split '\|'; $id = $parts[0]; $created = $parts[1] }; $images += [ordered]@{ tag=$it.tag; file=$it.file; imageId=$id; created=$created; sizeMB=[math]::Round((Get-Item $p).Length/1MB,1); sha256=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash } }; $m = [ordered]@{ package='AI Digital Twin Data Center offline'; builtAt=(Get-Date).ToString('yyyy-MM-dd HH:mm:ss'); builtOn=$env:COMPUTERNAME; aiStack=([bool](Test-Path 'offline\images\openmaic-local.tar')); images=$images }; $m | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath 'offline\manifest.json' -Encoding UTF8"
if errorlevel 1 (
  echo [WARN] Failed to write offline\manifest.json.
) else (
  echo [OK] offline\manifest.json generated.
)

echo.
echo ============================================================
echo   Offline package created: offline\images
echo ------------------------------------------------------------
dir /b /a-d "offline\images\*.tar"
for /f "delims=" %%i in ('docker image inspect --format "{{.Id}} {{.Created}}" 3d-datacenter:local 2^>nul') do echo   Web image  : %%i
echo   Modules    : governance + smart-ops + power + algorithm + technology + IDC-resource + platform (logger/diagnose)
echo   Checksums  : offline\images\SHA256SUMS.txt
echo   Manifest   : offline\manifest.json
if defined EXPORT_TEST echo   Test image : included ^(3d-datacenter-test.tar^)
if not defined EXPORT_TEST echo   Test image : not included ^(set WITH_TEST_IMAGE=1 before packaging^)
if exist "offline\images\openmaic-local.tar" (
  echo.
  echo   AI Stack   : included ^(OpenMAIC v1.6.1 + Postgres 16^)
  if exist "offline\images\ollama-latest.tar" (
    echo   Ollama    : included ^(ollama/ollama:latest^)
  ) else (
    echo   Ollama    : not included ^(set WITH_AI_OLLAMA=1 on online machine to export^)
    echo                offline machine pulls from mirror:
    echo                docker pull docker.m.daocloud.io/ollama/ollama:latest
  )
  echo   LLM Model  : qwen2.5-coder:3b (pull after first launch)
) else (
  echo   AI Stack   : not included ^(set WITH_AI=1 before packaging^)
)
echo ------------------------------------------------------------
echo   Copy the whole project folder to the offline machine
echo   (USB drive / intranet share), then double-click the
echo   one-click deploy script there. No internet access is required.
echo.
echo   Offline deployment + consistency check:
echo     1^) one-click deploy (self-check runs automatically)
echo     2^) optional integration tests: set RUN_TESTS=1 before deploy
echo     3^) AI stack: set WITH_AI=1 before deploy
echo ============================================================
echo.
pause
exit /b 0

:save_failed
echo [ERROR] Failed to export images. Check free disk space and retry.
pause
exit /b 1

:check_web_image
REM Retry the artifact assertions: docker run may fail transiently while the daemon is busy.
set /a CHK_TRY=0
:check_web_image_loop
set /a CHK_TRY+=1
call :check_web_image_once
if not errorlevel 1 exit /b 0
if %CHK_TRY% lss 3 (
  echo [WARN] Image artifact check attempt %CHK_TRY% failed, retrying...
  ping -n 3 127.0.0.1 >nul
  goto check_web_image_loop
)
exit /b 1

:check_web_image_once
REM Validate governance + smart-ops + power + algorithm + IDC resource + platform artifacts so a stale image is never exported.
REM Covers: collection page, asset engine, governance SQL, ops pages/modules/SQL,
REM         power pages/modules/engines, algorithm pages/routers/engines/migrations,
REM         IDC/PDU/network/layout/3D/monitor pages and the mock bundle,
REM         P0-P4 platform files (logger, diagnose, unified response envelope).
REM Freshness gate: the image must carry the CURRENT source stamp.
REM A missing or mismatched stamp means the image predates the sources - force a rebuild
REM before exporting. This prevents packaging a stale image whose files merely exist.
set "IMG_STAMP="
for /f "delims=" %%s in ('docker run --rm --entrypoint cat 3d-datacenter:local /app/.source-stamp 2^>nul') do set "IMG_STAMP=%%s"
if not "%IMG_STAMP%"=="%LOCAL_STAMP%" exit /b 1

docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/governance/processing/collection/index.html && test -f /app/server/governance/engines/assets.js && test -f /app/server/governance/sql/010_processing.sql && test -f /app/server/governance/sql/012_security_classification.sql && test -f /app/server/governance/sql/013_seed_power_permission.sql && test -f /app/dist/ops/overview/index.html && test -f /app/dist/ops/device/index.html && test -f /app/dist/ops/security/index.html && test -f /app/dist/ops/compute/index.html && test -f /app/server/ops/modules/security.js && test -f /app/server/ops/modules/effect.js && test -f /app/server/ops/sql/005_p2_ext.sql && test -f /app/server/ops/sql/006_security_def_quota_flow.sql && test -f /app/server/ops/sql/007_scene_ai.sql && test -f /app/server/ops/sql/008_seed_demo_tasks.sql && test -f /app/server/ops/sql/017_scheduler_lock.sql && test -f /app/server/ops/sql/018_power_module.sql && test -f /app/server/ops/sql/019_seed_power_rules.sql && test -f /app/server/ops/sql/020_power_risk_runbooks.sql && test -f /app/server/ops/engines/scheduler-lock.js && test -f /app/server/ops/engines/effect-inputs.js && test -f /app/server/ops/engines/operations-baseline.js && test -f /app/server/ops/engines/adapters/snmp.js && test -f /app/server/ops/engines/adapters/modbus.js && test -f /app/server/power/index.js && test -f /app/server/power/modules/control.js && test -f /app/server/power/engines/power-rca.js && test -f /app/server/power/engines/power-plan.js && test -f /app/dist/power/overview/index.html && test -f /app/dist/power/topology/index.html && test -f /app/dist/power/control/index.html && test -f /app/dist/power/analysis/index.html && test -f /app/dist/idc/datacenter/index.html && test -f /app/dist/idc/cabinet/index.html && test -f /app/dist/idc/device/index.html && test -f /app/dist/idc/template/index.html && test -f /app/dist/idc/pdu/index.html && test -f /app/dist/dashboard/index.html && test -f /app/dist/network/port/index.html && test -f /app/dist/network/connection/index.html && test -f /app/dist/network/topology/index.html && test -f /app/dist/layout/index.html && test -f /app/dist/cabinet3d/index.html && test -f /app/dist/datacenter3d/index.html && test -f /app/dist/monitor/environment/index.html && test -f /app/mock-dist/mock-bundle.cjs && test -f /app/server/logger.js && test -f /app/server/diagnose.js && test -f /app/server/create-app.js && test -d /app/node_modules/snmp-native && test -d /app/node_modules/modbus-serial" >nul 2>&1
if errorlevel 1 exit /b 1

REM A0-A5 algorithm governance artifacts: pages, routers, engines and migrations
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/algorithm/overview/index.html && test -f /app/dist/algorithm/asset/index.html && test -f /app/dist/algorithm/package/index.html && test -f /app/dist/algorithm/gate/index.html && test -f /app/dist/algorithm/approval/index.html && test -f /app/dist/algorithm/release/index.html && test -f /app/dist/algorithm/catalog/index.html && test -f /app/dist/algorithm/explain/index.html && test -f /app/dist/algorithm/evaluate/index.html && test -f /app/dist/algorithm/audit/index.html && test -f /app/server/algo/index.js && test -f /app/server/algo/engines/consistency.js && test -f /app/server/algo/engines/lineage.js && test -f /app/server/algo/engines/scheduler-tasks.js && test -f /app/server/algo/engines/risk-ticket.js && test -f /app/server/algo/modules/evaluate.js && test -f /app/server/algo/modules/audit.js && test -f /app/server/algo/modules/lineage.js && test -f /app/server/ops/sql/019_algo_governance.sql && test -f /app/server/ops/sql/024_algo_query_index.sql && test -f /app/server/ops/sql/025_algo_lineage_backfill.sql && test -f /app/server/governance/sql/014_seed_algo_permission.sql" >nul 2>&1
if errorlevel 1 exit /b 1

REM T0-T4 technology governance artifacts: pages, routers, engines, modules and migrations
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/tech/overview/index.html && test -f /app/dist/tech/asset/index.html && test -f /app/dist/tech/admission/index.html && test -f /app/dist/tech/baseline/index.html && test -f /app/dist/tech/supply-chain/index.html && test -f /app/dist/tech/xinchuang/index.html && test -f /app/dist/tech/audit/index.html && test -f /app/server/tech/index.js && test -f /app/server/tech/config.js && test -f /app/server/tech/db.js && test -f /app/server/tech/engines/state-machine.js && test -f /app/server/tech/engines/consistency.js && test -f /app/server/tech/engines/gate.js && test -f /app/server/tech/engines/sbom.js && test -f /app/server/tech/engines/risk.js && test -f /app/server/tech/engines/ticket.js && test -f /app/server/tech/engines/dependency.js && test -f /app/server/tech/engines/daily-tasks.js && test -f /app/server/tech/modules/overview.js && test -f /app/server/tech/modules/audit.js && test -f /app/server/tech/modules/assets.js && test -f /app/server/tech/modules/admission.js && test -f /app/server/tech/modules/consistency.js && test -f /app/server/tech/modules/baselines.js && test -f /app/server/tech/modules/changes.js && test -f /app/server/tech/modules/scans.js && test -f /app/server/tech/modules/vulnerabilities.js && test -f /app/server/tech/modules/licenses.js && test -f /app/server/tech/modules/exceptions.js && test -f /app/server/tech/modules/debts.js && test -f /app/server/tech/modules/xinchuang.js && test -f /app/server/tech/modules/export.js && test -f /app/server/tech/modules/gate.js && test -f /app/server/ops/sql/026_tech_governance.sql && test -f /app/server/ops/sql/027_tech_gate_rules.sql && test -f /app/server/ops/sql/028_tech_license_rules.sql && test -f /app/server/ops/sql/029_tech_seed_assets.sql && test -f /app/server/ops/sql/030_tech_index.sql && test -f /app/server/governance/sql/015_seed_tech_permission.sql" >nul 2>&1
if errorlevel 1 exit /b 1

REM Agent P4 artifacts: ChatDialog + Training + Orchestration + Security (backend router + front pages + SQL migrations + 核心 skills)
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/agent/chat/index.html && test -f /app/dist/agent/training/admin/index.html && test -f /app/dist/agent/orchestration/index.html && test -f /app/dist/agent/security/index.html && test -f /app/server/agent/index.js && test -f /app/server/agent/skills/training.js && test -f /app/server/agent/skills/summarizer.js && test -f /app/server/agent/skills/rca-explainer.js && test -f /app/server/agent/skills/decision-advisor.js && test -f /app/server/ops/sql/032_agent_runtime.sql && test -f /app/server/ops/sql/033_agent_training.sql && test -f /app/server/ops/sql/034_agent_chat_crud.sql && test -f /app/server/ops/sql/035_agent_training_admin.sql" >nul 2>&1
if errorlevel 1 exit /b 1

REM 可解释归因 artifacts (v1.7 新增): explains 路由 + explain engine
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/server/algo/modules/explains.js && test -f /app/server/algo/engines/explain.js" >nul 2>&1
if errorlevel 1 exit /b 1

exit /b %errorlevel%

:build_local_artifacts
REM Build dist/, mock-dist/ and the dependency audit locally for Dockerfile.fast.
REM prebuild already refreshes data\dependency-audit.json via audit:deps.
call npm run build
if errorlevel 1 exit /b 1
node scripts\bundle-mock.mjs
if errorlevel 1 exit /b 1
if not exist "data\dependency-audit.json" (
  node scripts\audit-deps.js
  if errorlevel 1 exit /b 1
)
exit /b 0

:save_image
REM %~1 image tag, %~2 tar path. Skip docker save when the existing tar already
REM matches the local image id recorded in offline\manifest.json (incremental export).
set "SAVE_ID="
for /f "delims=" %%i in ('docker image inspect --format "{{.Id}}" %~1 2^>nul') do set "SAVE_ID=%%i"
if not defined SAVE_ID goto save_image_do
if not exist "%~2" goto save_image_do
if not exist "offline\manifest.json" goto save_image_do
powershell -NoProfile -Command "try { $m = Get-Content -Raw 'offline\manifest.json' | ConvertFrom-Json; $hit = $m.images | Where-Object { $_.file -eq '%~nx2' -and $_.imageId -eq '%SAVE_ID%' }; if ($hit) { exit 0 } else { exit 1 } } catch { exit 1 }"
if errorlevel 1 goto save_image_do
echo [OK] %~1 unchanged - reuse %~2 ^(skip export^).
exit /b 0
:save_image_do
echo [INFO] Saving %~1 ...
docker save -o "%~2" %~1
if errorlevel 1 exit /b 1
exit /b 0
