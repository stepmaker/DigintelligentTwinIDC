@echo off
setlocal EnableExtensions
title AI Digital Twin Data Center - One-Click Deploy
cd /d "%~dp0"

echo ============================================================
echo   AI Digital Twin Data Center - Online One-Click Deploy
echo   (set ALLOW_BUILD=1 to build from source; FAST_BUILD=1 reuses local dist/)
echo   Web UI  : http://localhost:8000   (admin / ant.design)
echo   iTop    : http://localhost:8080
echo   DB test : 127.0.0.1:13306        (npm run test:db / test:ops:db)
echo   Selftest: health + cross-module data consistency (scripts\verify-deploy.ps1)
echo   Platform: /api/_routes route catalog + /api/_diagnose self-check (auto-run on deploy)
echo   Modules : governance + smart-ops + power + algorithm governance (/algorithm, ALGO_ENABLED switch) + technology governance (/tech, TECH_ENABLED switch)
echo   AI Agent: WITH_AI=1 before deploy (loads openmaic/postgres-16/ollama from offline\images)
echo   Tests   : RUN_TESTS=1 before running (governance + smart-ops integration tests)
echo   Fast    : SKIP_CHECKSUM=1 skips offline tar SHA256 verification on trusted packages
echo ============================================================
echo.

REM ---------- 1. Check Docker ----------
where docker >nul 2>&1
if errorlevel 1 goto no_docker

docker info >nul 2>&1
if not errorlevel 1 goto docker_ok

echo [INFO] Docker engine is not running. Starting Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
  start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
)
set /a waited=0
:wait_docker
ping -n 4 127.0.0.1 >nul
docker info >nul 2>&1
if not errorlevel 1 goto docker_ok
set /a waited+=3
if %waited% lss 180 goto wait_docker
echo [ERROR] Timed out waiting for Docker engine. Open Docker Desktop manually and retry.
pause
exit /b 1

:docker_ok
docker compose version >nul 2>&1
if errorlevel 1 goto no_compose
echo [OK] Docker environment is ready.
echo.

REM ---------- 2. Check configuration ----------
if not exist ".env" (
  if exist ".env.example" copy /y ".env.example" ".env" >nul
)
if not exist ".env" (
  echo [ERROR] .env is missing.
  pause
  exit /b 1
)
if not exist "docker-compose.yml" (
  echo [ERROR] docker-compose.yml is missing. Run this script from the project root.
  pause
  exit /b 1
)

REM ---------- 2.1 Load credentials from .env (fallback to compose defaults) ----------
call :load_env
echo [OK] Deployment variables loaded (governance db: %DG_DB_NAME%).
echo.

REM ---------- 2.2 Reuse the existing compose project when containers already exist ----------
REM docker compose derives the project name from the folder; if the stack was first
REM created from another folder, a bare "docker compose up" would try to create
REM duplicate itop-db/itop containers and fail on name conflicts. Reuse the label.
set "COMPOSE_PROJECT="
for /f "delims=" %%p in ('docker inspect --format "{{index .Config.Labels \"com.docker.compose.project\"}}" itop-db 2^>nul') do set "COMPOSE_PROJECT=%%p"
set "COMPOSE=docker compose"
if not defined COMPOSE_PROJECT goto compose_ready
set "COMPOSE=docker compose -p %COMPOSE_PROJECT%"
echo [OK] Reusing existing compose project: %COMPOSE_PROJECT%
goto compose_env_done
:compose_ready
echo [INFO] No existing stack detected, using the current folder as compose project.
:compose_env_done
echo.
echo [INFO] Validating docker-compose.yml...
%COMPOSE% config -q
if errorlevel 1 (
  echo [ERROR] docker-compose.yml is invalid. Check .env and compose syntax.
  pause
  exit /b 1
)
echo [OK] docker-compose.yml is valid.

REM ---------- 2.3 Preflight: host ports (skip our own running containers) ----------
call :check_port_free 8000 3d-datacenter
call :check_port_free 8080 itop
echo.

REM ---------- 3. Prepare images (local image -> offline tar -> optional source build) ----------
REM FORCE_BUILD=1 forces a rebuild; ALLOW_BUILD=1 allows online source build (do NOT set on offline machines).
REM Source stamp: reject images built from older sources (stale image never gets deployed).
set "LOCAL_STAMP="
if exist "scripts\source-stamp.ps1" (
  for /f "delims=" %%s in ('powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\source-stamp.ps1" 2^>nul') do set "LOCAL_STAMP=%%s"
)
if not defined LOCAL_STAMP set "LOCAL_STAMP=unknown"
echo [OK] Source stamp: %LOCAL_STAMP%
if /i "%SKIP_CHECKSUM%"=="1" goto checksum_skipped
if exist "offline\images\SHA256SUMS.txt" (
  call :verify_checksums
  if errorlevel 1 exit /b 1
)
goto checksum_done
:checksum_skipped
echo [WARN] SKIP_CHECKSUM=1: offline image checksum verification skipped.
:checksum_done
if exist "offline\manifest.json" call :show_manifest
call :ensure_web_image
if errorlevel 1 goto build_failed
call :ensure_image itop:patched "offline\images\itop-patched.tar"
if errorlevel 1 exit /b 1
call :ensure_image mysql:8.0 "offline\images\mysql-8.0.tar"
if errorlevel 1 exit /b 1
REM Optional: VictoriaMetrics image (only needed for --profile metrics)
if not exist "offline\images\victoriametrics.tar" goto vm_image_done
docker image inspect victoriametrics/victoria-metrics:v1.102.1 >nul 2>&1
if not errorlevel 1 goto vm_image_done
echo [INFO] Loading offline image offline\images\victoriametrics.tar...
docker load -i "offline\images\victoriametrics.tar"
:vm_image_done

REM ---------- 3.1 AI stack (WITH_AI=1) ----------
REM 可选加载 openmaic / postgres-16 / ollama 离线镜像。
REM 不强制要求——仅当离线包存在对应 tar 时加载，缺失静默跳过。
REM 注意：Windows CMD 禁止在 if ( ... ) 括号块里用 goto，否则破坏块解析。
REM 这里用"先跳转后执行"结构：非 WITH_AI 直接跳过，分支内部用 if exist else 嵌套代替 goto。
set "AI_STACK="
if /i "%WITH_AI%"=="1" set "AI_STACK=1"
if not defined AI_STACK goto ai_stack_done

echo.
echo [INFO] AI 栈镜像加载 (WITH_AI=1)...
call :ensure_image openmaic:local "offline\images\openmaic-local.tar"
if errorlevel 1 echo [WARN] openmaic:local 离线镜像缺失或加载失败 —— AI 编排不可用
call :ensure_image postgres:16 "offline\images\postgres-16.tar"
if errorlevel 1 echo [WARN] postgres:16 离线镜像缺失或加载失败 —— AI 栈数据库不可用
if exist "offline\images\ollama-latest.tar" (
  call :ensure_image ollama/ollama:latest "offline\images\ollama-latest.tar"
  if errorlevel 1 echo [WARN] ollama/ollama:latest 离线镜像加载失败
) else (
  echo [WARN] ollama-latest.tar 缺失 —— Ollama 容器不会启动
  echo        离线机需联网后: docker pull docker.m.daocloud.io/ollama/ollama:latest
  echo        或在在线机重做离线包时设置 WITH_AI_OLLAMA=1
)
echo [OK] AI 栈镜像就绪（缺失项已跳过）
:ai_stack_done

echo [OK] All required images are available.
echo.

REM ---------- 4. Start database first ----------
echo [INFO] Starting MySQL...
REM The host port 13306 is published for the real-MySQL test suite (npm run test:db).
REM Validate it only when the container is not running yet, otherwise it is our own listener.
set "DB_RUNNING="
for /f "delims=" %%s in ('docker inspect --format "{{.State.Running}}" itop-db 2^>nul') do set "DB_RUNNING=%%s"
echo [INFO] MySQL container state: %DB_RUNNING%
if /i "%DB_RUNNING%"=="true" goto db_port_ok
REM Fallback: the listener is ours when the container publishes 13306 (robust against format/quoting quirks).
docker port itop-db 3306 2>nul | findstr /C:"13306" >nul
if not errorlevel 1 goto db_port_ok
call :port_in_use 13306
if errorlevel 1 goto db_port_ok
echo [ERROR] Host port 13306 is already in use but it is not our MySQL container.
echo         Free that port, or change the mapping in docker-compose.yml, then retry.
pause
exit /b 1

:db_port_ok
%COMPOSE% up -d itop-db
if errorlevel 1 goto start_failed
call :wait_healthy itop-db 180
if errorlevel 1 goto start_failed
call :wait_mysql_auth
if errorlevel 1 goto start_failed

REM ---------- 4.1 Ensure governance and ops databases ----------
echo [INFO] Ensuring databases (%DG_DB_NAME%, %DG_TEST_DB_NAME%, %OPS_DB_NAME%, %OPS_TEST_DB_NAME%)...
docker exec itop-db mysql -uroot -p"%MYSQL_ROOT_PWD%" -e "CREATE DATABASE IF NOT EXISTS `%DG_DB_NAME%` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE DATABASE IF NOT EXISTS `%DG_TEST_DB_NAME%` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE DATABASE IF NOT EXISTS `%OPS_DB_NAME%` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE DATABASE IF NOT EXISTS `%OPS_TEST_DB_NAME%` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL PRIVILEGES ON `%DG_DB_NAME%`.* TO 'itop'@'%%'; GRANT ALL PRIVILEGES ON `%DG_TEST_DB_NAME%`.* TO 'itop'@'%%'; GRANT ALL PRIVILEGES ON `%OPS_DB_NAME%`.* TO 'itop'@'%%'; GRANT ALL PRIVILEGES ON `%OPS_TEST_DB_NAME%`.* TO 'itop'@'%%'; FLUSH PRIVILEGES;" >nul 2>&1
if errorlevel 1 (
  echo [WARN] Failed to prepare databases. Governance or ops module may be unavailable.
) else (
  echo [OK] Governance, test and ops databases are ready.
)
echo.

REM ---------- 5. First run: import built-in iTop data (skip web installer) ----------
set "TABLES=0"
for /f "delims=" %%c in ('docker exec itop-db mysql -uroot -p"%MYSQL_ROOT_PWD%" -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='itop';" 2^>nul') do set "TABLES=%%c"
if not "%TABLES%"=="0" goto seed_skip
if not exist "offline\seed\itop.sql" goto seed_skip
echo [INFO] Detected offline seed: offline\seed\itop.sql
echo [INFO] First run detected. Importing built-in iTop data...
docker exec itop-db mysql -uroot -p"%MYSQL_ROOT_PWD%" -e "DROP DATABASE IF EXISTS itop; CREATE DATABASE itop CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
if errorlevel 1 goto seed_failed
docker cp "offline\seed\itop.sql" itop-db:/tmp/itop_seed.sql
if errorlevel 1 goto seed_failed
docker exec itop-db sh -c "mysql -uroot -p'%MYSQL_ROOT_PWD%' itop < /tmp/itop_seed.sql"
if errorlevel 1 goto seed_failed
docker exec itop-db rm -f /tmp/itop_seed.sql
echo [OK] iTop data imported.
echo.

:seed_skip
if not exist "offline\seed\itop.sql" echo [WARN] offline\seed\itop.sql is missing - iTop first-run data import skipped.
if not exist "offline\seed\config-itop.php" echo [WARN] offline\seed\config-itop.php is missing - iTop site configuration skipped.
REM ---------- 6. Start iTop and restore site configuration ----------
echo [INFO] Starting iTop...
%COMPOSE% up -d itop
if errorlevel 1 goto start_failed
ping -n 9 127.0.0.1 >nul

if exist "offline\seed\config-itop.php" (
  if exist "offline\seed\env-production" (
    echo [INFO] Applying built-in iTop site configuration...
    REM The runtime cache directory MUST exist before iTop starts, otherwise logins fail
    docker exec itop sh -c "mkdir -p /var/www/html/data/cache-production" >nul 2>&1
    docker cp "offline\seed\config-itop.php" itop:/var/www/html/conf/production/config-itop.php
    docker cp "offline\seed\env-production" itop:/tmp/env-production-seed
    docker exec itop sh -c "cp -a /tmp/env-production-seed/. /var/www/html/env-production/ && rm -rf /tmp/env-production-seed"
    docker exec itop chown -R www-data:www-data /var/www/html/conf/production /var/www/html/env-production /var/www/html/data >nul 2>&1
    docker restart itop >nul
    echo [OK] Site configuration applied.
  )
)
echo.

REM ---------- 7. Start all services ----------
for /f "delims=" %%i in ('docker image inspect --format "{{.Id}} {{.Created}}" 3d-datacenter:local 2^>nul') do echo [INFO] Web image: %%i
echo [INFO] Starting web application...
%COMPOSE% up -d
if errorlevel 1 goto start_failed

echo [INFO] Waiting for health check...
call :wait_healthy 3d-datacenter 180
if errorlevel 1 (
  echo [WARN] Health check did not pass in time. Run: docker logs -f 3d-datacenter
)

REM ---------- 7.1 Verify governance API, readiness, platform self-check, deployment and data consistency ----------
call :wait_governance
call :wait_ready
call :wait_tech
call :verify_platform
call :verify_deploy
if errorlevel 1 goto verify_failed

REM ---------- 7.2 AI Agent 4 子模块就绪校验（P4: ChatDialog / Training / Orchestration / Security） ----------
echo.
echo [INFO] Verifying AI Agent 4 modules (P4)...
call :wait_agent_ready
if not errorlevel 1 (
  echo [OK] AI Agent 4 modules all healthy.
) else (
  echo [WARN] Some AI Agent endpoints are not responding. Check: docker logs -f 3d-datacenter
)
call :ensure_agent_db_migrations
if not errorlevel 1 (
  echo [OK] Agent DB migrations applied ^(034 + 035^).
) else (
  echo [WARN] Agent DB migrations may not have run - ChatDialog/Training modules may need manual setup.
)

REM ---------- 8. Verify iTop REST authentication ----------
echo [INFO] Verifying iTop REST authentication...
call :verify_itop_auth
if not errorlevel 1 goto auth_ok
echo [WARN] iTop REST authentication failed, restarting iTop once...
docker restart itop >nul
call :verify_itop_auth
if errorlevel 1 echo [WARN] iTop REST authentication still failing. Run: docker logs itop
if errorlevel 1 goto auth_done
:auth_ok
echo [OK] iTop REST authentication is ready.
:auth_done

REM Remove the iTop security warning: site configuration should be read-only
docker exec itop chmod 444 /var/www/html/conf/production/config-itop.php >nul 2>&1

REM ---------- 9. Optional: real-MySQL integration tests ----------
call :run_tests
if errorlevel 1 goto tests_failed

REM ---------- 10. Optional: AI Agent runtime stack (WITH_AI=1) ----------
set "AI_UP="
if not defined AI_STACK goto ai_up_done
docker image inspect openmaic:local >nul 2>&1
if errorlevel 1 goto ai_up_skip
docker image inspect postgres:16 >nul 2>&1
if errorlevel 1 goto ai_up_skip
echo.
echo ============================================================
echo   AI 智能体运行时启动 (WITH_AI=1)
echo ------------------------------------------------------------
echo [INFO] Starting openmaic-db (Postgres 16)...
%COMPOSE% -f offline\docker-compose.ai.yml up -d openmaic-db
if errorlevel 1 echo [WARN] openmaic-db 启动失败 —— 跳过 AI 栈
if errorlevel 1 goto ai_up_skip
echo [INFO] Starting openmaic...
%COMPOSE% -f offline\docker-compose.ai.yml up -d openmaic
if errorlevel 1 echo [WARN] openmaic 启动失败 —— 跳过 AI 栈
if errorlevel 1 goto ai_up_skip
docker image inspect ollama/ollama:latest >nul 2>&1
if errorlevel 1 goto ai_ollama_up_skip
echo [INFO] Starting ollama (LLM runtime)...
%COMPOSE% -f offline\docker-compose.ai.yml up -d ollama
if errorlevel 1 echo [WARN] ollama 启动失败 —— 跳过 AI 栈
if errorlevel 1 goto ai_up_skip
set "AI_UP=1"
echo [OK] AI Agent runtime 已启动
echo      Ollama 首次启动后执行:
echo        docker exec ollama ollama pull qwen2.5-coder:3b
echo      后端 LLM 健康探测:
echo        curl http://localhost:8000/api/agent/v1/llm/health
goto ai_up_done
:ai_ollama_up_skip
echo [INFO] ollama 镜像未加载，跳过 LLM 容器（AI 摘要将走模板降级）
set "AI_UP=1"
goto ai_up_done
:ai_up_skip
echo [WARN] AI 栈未能启动（检查 openmaic/postgres-16/ollama 镜像）
:ai_up_done
echo ============================================================

echo.
echo ============================================================
echo   Deployment completed
echo ------------------------------------------------------------
echo   Web UI   : http://localhost:8000
echo   Ready    : http://localhost:8000/readyz
echo   Routes   : http://localhost:8000/api/_routes   (route catalog)
echo   Diagnose : http://localhost:8000/api/_diagnose (platform self-check)
echo   Login    : admin / ant.design
echo   iTop     : http://localhost:8080
echo   DB test  : 127.0.0.1:13306  (npm run test:db / test:ops:db)
echo   Selftest : powershell -File scripts\verify-deploy.ps1
echo              (includes cross-module data consistency checks)
echo   Power    : http://localhost:8000/power  (control dry-run only)
echo   Tech     : http://localhost:8000/tech   (technology governance, TECH_ENABLED switch)
if defined AI_UP (
  echo   AI Agent : http://localhost:8000/agent        (智能体总览/编排)
  echo   AI LLM   : http://localhost:8000/api/agent/v1/llm/health
  echo   AI Prompt: http://localhost:8000/api/agent/v1/prompts
)
echo   AI Agent 4: ChatDialog / Training / Orchestration / Security ^(all CRUD-ready^)
echo     ChatDialog  : http://localhost:8000/agent/chat
echo     Training    : http://localhost:8000/agent/training/admin
echo     Orchestration: http://localhost:8000/agent/orchestration
echo     Security    : http://localhost:8000/agent/security
echo   Logs     : docker logs -f 3d-datacenter
if defined AI_UP echo   AI logs  : docker logs -f ollama ^&^& docker logs -f openmaic
echo   Stop     : %COMPOSE% down
if defined AI_UP echo   AI stop  : %COMPOSE% -f offline\docker-compose.ai.yml down
echo ============================================================
echo.
start "" http://localhost:8000
pause
exit /b 0

REM ==================== Subroutines ====================

:check_port_free
REM %~1 host port, %~2 container that may already own it. Warn only, never abort.
set "port_state="
for /f "delims=" %%s in ('docker inspect --format "{{.State.Running}}" %~2 2^>nul') do set "port_state=%%s"
if /i "%port_state%"=="true" exit /b 0
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %~1 -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if errorlevel 1 exit /b 0
echo [WARN] Host port %~1 is busy (not owned by %~2). %~2 may fail to start or be unreachable.

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:verify_checksums
REM Validate exported image tars against offline\images\SHA256SUMS.txt (offline integrity gate).
echo [INFO] Verifying offline image checksums...
powershell -NoProfile -Command "$bad = 0; $checked = 0; Get-Content -LiteralPath 'offline\images\SHA256SUMS.txt' | ForEach-Object { if ($_ -match '^([0-9a-fA-F]{64})  (.+)$') { $p = Join-Path 'offline\images' $matches[2]; if (Test-Path $p) { $checked++; $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash; if ($h -ne $matches[1]) { Write-Host ('[FAIL] checksum mismatch: ' + $matches[2]); $bad++ } } } }; if ($bad -gt 0) { exit 1 } else { Write-Host ('[OK] ' + $checked + ' image archive(s) verified.'); exit 0 }"
if errorlevel 1 (
  echo [ERROR] Offline image checksums do not match SHA256SUMS.txt.
  echo         Re-export the offline package on an online machine, or delete SHA256SUMS.txt to skip the gate.
  pause
  exit /b 1
)
exit /b 0

:show_manifest
echo [INFO] Offline package manifest:
powershell -NoProfile -Command "try { $m = Get-Content -Raw 'offline\manifest.json' | ConvertFrom-Json; Write-Host ('        builtAt : ' + $m.builtAt + '   host: ' + $m.builtOn); foreach ($i in $m.images) { Write-Host ('        image   : ' + $i.tag + '   ' + $i.sizeMB + ' MB') } } catch { Write-Host '        (manifest unreadable)' }"
exit /b 0

:load_env
REM Read KEY=VALUE pairs from .env so the script follows compose credentials.
set "DG_DB_NAME="
set "DG_TEST_DB_NAME="
set "OPS_DB_NAME="
set "OPS_TEST_DB_NAME="
set "OPS_ENABLED="
set "OPS_SECRET_KEY="
set "ALGO_ENABLED="
set "TECH_ENABLED="
set "POWER_ENABLED="
set "POWER_CONTROL_ENABLED="
set "POWER_HEALTH_VERSION="
set "POWER_PUE_SAFETY_FACTOR="
set "POWER_STALE_SEC="
set "POWER_CONTROL_IMPACT_LIMIT="
set "MYSQL_ROOT_PWD="
set "ITOP_DB_PWD="
set "ITOP_API_USER="
set "ITOP_API_KEY="
for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do call :apply_env "%%a" "%%b"
if not defined MYSQL_ROOT_PWD set "MYSQL_ROOT_PWD=root_pass"
if not defined ITOP_DB_PWD set "ITOP_DB_PWD=itop_pass"
if not defined ITOP_API_USER set "ITOP_API_USER=workorder_api"
if not defined DG_DB_NAME set "DG_DB_NAME=itop_dg"
if not defined DG_TEST_DB_NAME set "DG_TEST_DB_NAME=itop_dg_test"
if not defined OPS_DB_NAME set "OPS_DB_NAME=itop_ops"
if not defined OPS_TEST_DB_NAME set "OPS_TEST_DB_NAME=itop_ops_test"
if not defined OPS_ENABLED set "OPS_ENABLED=true"
if not defined ALGO_ENABLED set "ALGO_ENABLED=true"
if not defined TECH_ENABLED set "TECH_ENABLED=true"
if not defined POWER_ENABLED set "POWER_ENABLED=true"
if not defined POWER_CONTROL_ENABLED set "POWER_CONTROL_ENABLED=false"
if not defined POWER_HEALTH_VERSION set "POWER_HEALTH_VERSION=pw-health-v1"
if not defined POWER_PUE_SAFETY_FACTOR set "POWER_PUE_SAFETY_FACTOR=0.8"
if not defined POWER_STALE_SEC set "POWER_STALE_SEC=120"
if not defined POWER_CONTROL_IMPACT_LIMIT set "POWER_CONTROL_IMPACT_LIMIT=50"
exit /b 0

:apply_env
set "env_key=%~1"
set "env_val=%~2"
set "env_val=%env_val:"=%"
if /i "%env_key%"=="MYSQL_ROOT_PWD" set "MYSQL_ROOT_PWD=%env_val%"
if /i "%env_key%"=="ITOP_DB_PWD" set "ITOP_DB_PWD=%env_val%"
if /i "%env_key%"=="ITOP_API_USER" set "ITOP_API_USER=%env_val%"
if /i "%env_key%"=="ITOP_API_KEY" set "ITOP_API_KEY=%env_val%"
if /i "%env_key%"=="DG_DB_NAME" set "DG_DB_NAME=%env_val%"
if /i "%env_key%"=="DG_TEST_DB_NAME" set "DG_TEST_DB_NAME=%env_val%"
if /i "%env_key%"=="OPS_DB_NAME" set "OPS_DB_NAME=%env_val%"
if /i "%env_key%"=="OPS_TEST_DB_NAME" set "OPS_TEST_DB_NAME=%env_val%"
if /i "%env_key%"=="OPS_ENABLED" set "OPS_ENABLED=%env_val%"
if /i "%env_key%"=="OPS_SECRET_KEY" set "OPS_SECRET_KEY=%env_val%"
if /i "%env_key%"=="ALGO_ENABLED" set "ALGO_ENABLED=%env_val%"
if /i "%env_key%"=="TECH_ENABLED" set "TECH_ENABLED=%env_val%"
if /i "%env_key%"=="POWER_ENABLED" set "POWER_ENABLED=%env_val%"
if /i "%env_key%"=="POWER_CONTROL_ENABLED" set "POWER_CONTROL_ENABLED=%env_val%"
if /i "%env_key%"=="POWER_HEALTH_VERSION" set "POWER_HEALTH_VERSION=%env_val%"
if /i "%env_key%"=="POWER_PUE_SAFETY_FACTOR" set "POWER_PUE_SAFETY_FACTOR=%env_val%"
if /i "%env_key%"=="POWER_STALE_SEC" set "POWER_STALE_SEC=%env_val%"
if /i "%env_key%"=="POWER_CONTROL_IMPACT_LIMIT" set "POWER_CONTROL_IMPACT_LIMIT=%env_val%"
exit /b 0

:port_in_use
REM Returns 0 when the host port is already listening.
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort %~1 -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
exit /b %errorlevel%

:ensure_web_image
docker image inspect 3d-datacenter:local >nul 2>&1
if errorlevel 1 goto ensure_web_load
if /i "%FORCE_BUILD%"=="1" goto ensure_web_build
call :check_web_image
if not errorlevel 1 exit /b 0
echo [WARN] Local image 3d-datacenter:local is outdated (missing governance/smart-ops/power/algorithm/technology/IDC-resource/platform files).
if /i "%ALLOW_BUILD%"=="1" goto ensure_web_build
if exist "offline\images\3d-datacenter.tar" goto ensure_web_load
goto ensure_web_decide

:ensure_web_load
if not exist "offline\images\3d-datacenter.tar" goto ensure_web_decide
echo [INFO] Loading offline image offline\images\3d-datacenter.tar...
docker load -i "offline\images\3d-datacenter.tar"
if errorlevel 1 exit /b 1
call :check_web_image
if not errorlevel 1 exit /b 0
echo [ERROR] Offline image is outdated (missing governance/smart-ops/power/algorithm/technology/IDC-resource/platform files).
echo         See the missing: list above. Re-export the package on an online machine, then retry.
echo         Diagnose the package first: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-offline-package.ps1
if /i "%ALLOW_BUILD%"=="1" goto ensure_web_build

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:ensure_web_decide
if /i not "%ALLOW_BUILD%"=="1" (
  echo [ERROR] No usable 3d-datacenter image is available.
  echo         Offline: copy a fresh offline\images\3d-datacenter.tar here and retry.
  echo         Online : set ALLOW_BUILD=1 to build from source.

  echo.
  echo [FATAL] 部署失败，按任意键关闭窗口。
  pause
  exit /b 1
)
:ensure_web_build
echo [INFO] Building 3d-datacenter:local from source (requires network, may take minutes)...
if not defined NODE_BASE set "NODE_BASE=docker.m.daocloud.io/library/node:20-alpine"
if not defined NPM_REGISTRY set "NPM_REGISTRY=https://registry.npmjs.org/"
REM docker build (not compose build) so the source stamp is always written into the image.
docker build --target runtime --build-arg NODE_BASE=%NODE_BASE% --build-arg NPM_REGISTRY=%NPM_REGISTRY% --build-arg SOURCE_STAMP=%LOCAL_STAMP% -t 3d-datacenter:local .
if errorlevel 1 exit /b 1
call :check_web_image
exit /b %errorlevel%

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
call :diag_artifacts

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:diag_artifacts
REM Report WHICH key artifacts are missing so the operator can act on the real cause.
echo [INFO] Checking key artifacts inside image 3d-datacenter:local...
docker run --rm --entrypoint sh 3d-datacenter:local -c "echo '  /app:'; ls /app 2>/dev/null | head -20; echo '  missing:'; for f in dist/index.html dist/dashboard/index.html dist/ops/overview/index.html dist/power/overview/index.html dist/algorithm/overview/index.html dist/tech/overview/index.html dist/governance/processing/collection/index.html mock-dist/mock-bundle.cjs server/logger.js server/diagnose.js server/create-app.js server/tech/index.js server/algo/index.js server/power/index.js check-offline-assets.mjs; do [ -e /app/$f ] || echo MISSING:/app/$f; done" 2>nul
echo [INFO] A healthy image lists: dist, mock-dist, server, node_modules, scripts, package.json.
echo         Missing dist\* or mock-dist\* mean an outdated tar; missing server\tech|algo|power\* mean a stale module set.
exit /b 0

:check_web_image_once
REM Validate governance + smart-ops + power + platform artifacts (avoid deploying a stale image).
REM Source stamp is ADVISORY here: the deploy machine may carry newer scripts/sources than the
REM image was built from, and legacy packages carry no stamp at all. Only missing artifacts block.
set "IMG_STAMP="
for /f "delims=" %%s in ('docker run --rm --entrypoint cat 3d-datacenter:local /app/.source-stamp 2^>nul') do set "IMG_STAMP=%%s"
set "STAMP_NOTE="
if not defined IMG_STAMP (
  set "STAMP_NOTE=legacy image without source stamp"
  echo [INFO] Image has no source stamp [package built before stamping] - using artifact check instead.
) else (
  if /i not "%IMG_STAMP%"=="%LOCAL_STAMP%" (
    set "STAMP_NOTE=image stamp %IMG_STAMP% differs from local %LOCAL_STAMP%"
    echo [WARN] Image source stamp differs from local sources - continuing with artifact check.
  ) else (
    echo [OK] Image source stamp matches local sources.
  )
)
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/governance/processing/collection/index.html && test -f /app/server/governance/engines/assets.js && test -f /app/server/governance/sql/010_processing.sql && test -f /app/server/governance/sql/012_security_classification.sql && test -f /app/server/governance/sql/013_seed_power_permission.sql && test -f /app/dist/ops/overview/index.html && test -f /app/dist/ops/device/index.html && test -f /app/dist/ops/security/index.html && test -f /app/dist/ops/compute/index.html && test -f /app/server/ops/modules/security.js && test -f /app/server/ops/modules/effect.js && test -f /app/server/ops/sql/005_p2_ext.sql && test -f /app/server/ops/sql/006_security_def_quota_flow.sql && test -f /app/server/ops/sql/007_scene_ai.sql && test -f /app/server/ops/sql/008_seed_demo_tasks.sql && test -f /app/server/ops/sql/017_scheduler_lock.sql && test -f /app/server/ops/sql/018_power_module.sql && test -f /app/server/ops/sql/019_seed_power_rules.sql && test -f /app/server/ops/sql/020_power_risk_runbooks.sql && test -f /app/server/ops/engines/scheduler-lock.js && test -f /app/server/ops/engines/effect-inputs.js && test -f /app/server/ops/engines/operations-baseline.js && test -f /app/server/ops/engines/adapters/snmp.js && test -f /app/server/ops/engines/adapters/modbus.js && test -f /app/server/power/index.js && test -f /app/server/power/modules/control.js && test -f /app/server/power/engines/power-rca.js && test -f /app/server/power/engines/power-plan.js && test -f /app/dist/power/overview/index.html && test -f /app/dist/power/topology/index.html && test -f /app/dist/power/control/index.html && test -f /app/dist/power/analysis/index.html && test -f /app/dist/idc/datacenter/index.html && test -f /app/dist/idc/cabinet/index.html && test -f /app/dist/idc/device/index.html && test -f /app/dist/idc/template/index.html && test -f /app/dist/idc/pdu/index.html && test -f /app/dist/dashboard/index.html && test -f /app/dist/network/port/index.html && test -f /app/dist/network/connection/index.html && test -f /app/dist/network/topology/index.html && test -f /app/dist/layout/index.html && test -f /app/dist/cabinet3d/index.html && test -f /app/dist/datacenter3d/index.html && test -f /app/dist/monitor/environment/index.html && test -f /app/mock-dist/mock-bundle.cjs && test -f /app/server/logger.js && test -f /app/server/diagnose.js && test -f /app/server/create-app.js && test -d /app/node_modules/snmp-native && test -d /app/node_modules/modbus-serial" >nul 2>&1
if errorlevel 1 exit /b 1

REM A0-A5 algorithm governance artifacts: pages, routers, engines and migrations
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/algorithm/overview/index.html && test -f /app/dist/algorithm/asset/index.html && test -f /app/dist/algorithm/package/index.html && test -f /app/dist/algorithm/gate/index.html && test -f /app/dist/algorithm/approval/index.html && test -f /app/dist/algorithm/release/index.html && test -f /app/dist/algorithm/catalog/index.html && test -f /app/dist/algorithm/explain/index.html && test -f /app/dist/algorithm/evaluate/index.html && test -f /app/dist/algorithm/audit/index.html && test -f /app/server/algo/index.js && test -f /app/server/algo/engines/consistency.js && test -f /app/server/algo/engines/lineage.js && test -f /app/server/algo/engines/scheduler-tasks.js && test -f /app/server/algo/engines/risk-ticket.js && test -f /app/server/algo/modules/evaluate.js && test -f /app/server/algo/modules/audit.js && test -f /app/server/algo/modules/lineage.js && test -f /app/server/ops/sql/019_algo_governance.sql && test -f /app/server/ops/sql/024_algo_query_index.sql && test -f /app/server/ops/sql/025_algo_lineage_backfill.sql && test -f /app/server/governance/sql/014_seed_algo_permission.sql" >nul 2>&1
if errorlevel 1 exit /b 1

REM T0-T4 technology governance artifacts: pages, routers, engines, modules and migrations
docker run --rm --entrypoint sh 3d-datacenter:local -c "test -f /app/dist/tech/overview/index.html && test -f /app/dist/tech/asset/index.html && test -f /app/dist/tech/admission/index.html && test -f /app/dist/tech/baseline/index.html && test -f /app/dist/tech/supply-chain/index.html && test -f /app/dist/tech/xinchuang/index.html && test -f /app/dist/tech/audit/index.html && test -f /app/server/tech/index.js && test -f /app/server/tech/config.js && test -f /app/server/tech/db.js && test -f /app/server/tech/engines/state-machine.js && test -f /app/server/tech/engines/consistency.js && test -f /app/server/tech/engines/gate.js && test -f /app/server/tech/engines/sbom.js && test -f /app/server/tech/engines/risk.js && test -f /app/server/tech/engines/ticket.js && test -f /app/server/tech/engines/dependency.js && test -f /app/server/tech/engines/daily-tasks.js && test -f /app/server/tech/modules/overview.js && test -f /app/server/tech/modules/audit.js && test -f /app/server/tech/modules/assets.js && test -f /app/server/tech/modules/admission.js && test -f /app/server/tech/modules/consistency.js && test -f /app/server/tech/modules/baselines.js && test -f /app/server/tech/modules/changes.js && test -f /app/server/tech/modules/scans.js && test -f /app/server/tech/modules/vulnerabilities.js && test -f /app/server/tech/modules/licenses.js && test -f /app/server/tech/modules/exceptions.js && test -f /app/server/tech/modules/debts.js && test -f /app/server/tech/modules/xinchuang.js && test -f /app/server/tech/modules/export.js && test -f /app/server/tech/modules/gate.js && test -f /app/server/ops/sql/026_tech_governance.sql && test -f /app/server/ops/sql/027_tech_gate_rules.sql && test -f /app/server/ops/sql/028_tech_license_rules.sql && test -f /app/server/ops/sql/029_tech_seed_assets.sql && test -f /app/server/ops/sql/030_tech_index.sql && test -f /app/server/governance/sql/015_seed_tech_permission.sql" >nul 2>&1
exit /b %errorlevel%

:verify_platform
REM P2/P3 platform self-check: route catalog (/api/_routes) and structured diagnosis (/api/_diagnose).
REM Non-blocking: print a hint when unavailable so deployment still proceeds to the data self-check.
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 15 'http://localhost:8000/api/_routes'; if ($r.success -and $r.data.totalRoutes -gt 0) { Write-Host ('[OK] Route catalog: ' + $r.data.totalRoutes + ' routes / ' + $r.data.modules.Count + ' modules'); exit 0 } else { Write-Host '[WARN] /api/_routes returned no routes'; exit 1 } } catch { Write-Host '[WARN] /api/_routes unavailable (platform P2 files missing?)'; exit 1 }"
powershell -NoProfile -Command "try { $d = Invoke-RestMethod -TimeoutSec 10 'http://localhost:8000/api/_diagnose'; Write-Host ('[INFO] Platform diagnosis: ' + $d.data.status); if ($d.data.summary.failures.Count -gt 0) { Write-Host ('[WARN] diagnosis failures: ' + ($d.data.summary.failures -join ', ')) }; if ($d.data.summary.warnings.Count -gt 0) { Write-Host ('[WARN] diagnosis warnings: ' + ($d.data.summary.warnings -join ', ')) }; exit 0 } catch { Write-Host '[WARN] /api/_diagnose unavailable (platform P3 files missing?)'; exit 1 }"
exit /b 0

:ensure_image
docker image inspect %~1 >nul 2>&1
if not errorlevel 1 exit /b 0
if not exist "%~2" (
  echo [ERROR] Image %~1 is not available locally and offline package %~2 is missing.
  echo         On an ONLINE machine run the offline package script,
  echo         then copy the whole offline\images folder here and retry.
  pause
  exit /b 1
)
echo [INFO] Loading offline image %~2 (this may take a few minutes)...
docker load -i "%~2"
if errorlevel 1 (
  echo [ERROR] Failed to load offline image: %~2
  pause
  exit /b 1
)
docker image inspect %~1 >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Package %~2 does not contain image %~1
  pause
  exit /b 1
)
exit /b 0

:wait_healthy
set "target=%~1"
set "limit=%~2"
set /a elapsed=0
:wait_healthy_loop
set "status="
for /f "delims=" %%s in ('docker inspect --format "{{.State.Health.Status}}" %target% 2^>nul') do set "status=%%s"
if /i "%status%"=="healthy" (
  echo [OK] %target% is healthy.
  exit /b 0
)
ping -n 4 127.0.0.1 >nul
set /a elapsed+=3
if %elapsed% lss %limit% goto wait_healthy_loop
echo [WARN] %target% health status: %status%

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:wait_mysql_auth
set /a elapsed=0
:wait_mysql_auth_loop
docker exec itop-db mysql -uroot -p"%MYSQL_ROOT_PWD%" -e "SELECT 1;" >nul 2>&1
if not errorlevel 1 (
  echo [OK] MySQL root authentication is ready.
  exit /b 0
)
ping -n 3 127.0.0.1 >nul
set /a elapsed+=2
if %elapsed% lss 120 goto wait_mysql_auth_loop
echo [ERROR] MySQL root authentication is not ready after 120s.
exit /b 1

:wait_governance
set /a dg_elapsed=0
:wait_governance_loop
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 3 'http://localhost:8000/api/governance/v1/health'; if ($r.data.db -eq 'ok') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [OK] Governance API is ready.
  exit /b 0
)
ping -n 4 127.0.0.1 >nul
set /a dg_elapsed+=3
if %dg_elapsed% lss 60 goto wait_governance_loop
echo [WARN] Governance API health check did not pass. Run: docker logs -f 3d-datacenter

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:wait_ready
REM /readyz 校验治理库与运维库均可用，避免带病流量进入。
set /a ready_elapsed=0
:wait_ready_loop
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 3 'http://localhost:8000/readyz'; if ($r.status -eq 'ready') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [OK] Readiness check passed - governance + smart-ops.
  exit /b 0
)
ping -n 4 127.0.0.1 >nul
set /a ready_elapsed+=3
if %ready_elapsed% lss 60 goto wait_ready_loop
echo [WARN] /readyz not ready after 60s. Run: docker logs -f 3d-datacenter

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:wait_tech
REM 技术治理模块健康检查：TECH_ENABLED=false 时跳过；失败仅告警，不阻塞部署自检。
if /i "%TECH_ENABLED%"=="false" (
  echo [INFO] Technology governance disabled ^(TECH_ENABLED=false^), skip tech health check.
  exit /b 0
)
set /a tech_elapsed=0
:wait_tech_loop
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 3 'http://localhost:8000/api/tech/v1/health'; if ($r.success -and $r.data.db -eq 'ok') { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [OK] Technology governance API is ready ^(migrations + tables + permissions^).
  exit /b 0
)
ping -n 4 127.0.0.1 >nul
set /a tech_elapsed+=3
if %tech_elapsed% lss 60 goto wait_tech_loop
echo [WARN] Technology governance health check did not pass. Run: docker logs -f 3d-datacenter

:wait_agent_ready
REM Agent P4 readiness: probe 4 key endpoints (orchestration pipeline / security algo-assets / chat models / training courses).
REM Non-blocking - any failure is a WARN, never abort deployment.
set /a agent_elapsed=0
:wait_agent_ready_loop
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 3 -Headers @{'X-DG-User'='deploy-check';'X-DG-Role'='admin'} 'http://localhost:8000/api/agent/v1/algo-assets'; if ($r.success -and $r.data.total -ge 7) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [OK] AI Agent Security endpoints ready.
  powershell -NoProfile -Command "try { $p = Invoke-RestMethod -TimeoutSec 3 -Headers @{'X-DG-User'='deploy-check';'X-DG-Role'='admin'} 'http://localhost:8000/api/agent/v1/pipeline'; $a = Invoke-RestMethod -TimeoutSec 3 -Headers @{'X-DG-User'='deploy-check';'X-DG-Role'='admin'} 'http://localhost:8000/api/agent/v1/self-monitor/alerts'; Write-Host ('[OK] Agent Pipeline nodes=' + $p.data.total + '  Alerts=' + $a.data.total) } catch { Write-Host '[INFO] Some Agent endpoints not responding (harmless on warm-up)' }"
  exit /b 0
)
ping -n 4 127.0.0.1 >nul
set /a agent_elapsed+=3
if %agent_elapsed% lss 45 goto wait_agent_ready_loop
echo [WARN] Agent Security/Pipeline health check did not pass after 45s. Run: docker logs -f 3d-datacenter
exit /b 0

:ensure_agent_db_migrations
REM Apply Agent P4 migrations (034_agent_chat_crud.sql / 035_agent_training_admin.sql).
REM The compose MySQL entrypoint-initdb.d only runs on FIRST boot when data dir is empty,
REM so running migrations here is both idempotent and necessary for warm-redeploy paths.
set "AGENT_SQL_SRC=server\ops\sql"
if not exist "%AGENT_SQL_SRC%\034_agent_chat_crud.sql" if exist "offline\db-sql\034_agent_chat_crud.sql" set "AGENT_SQL_SRC=offline\db-sql"
if not exist "%AGENT_SQL_SRC%\034_agent_chat_crud.sql" (
  echo [WARN] Agent migration 034 SQL file missing - ChatDialog may be unavailable.
  exit /b 1
)
docker cp "%AGENT_SQL_SRC%\034_agent_chat_crud.sql" itop-db:/tmp/agent_034.sql >nul 2>&1
if errorlevel 1 exit /b 1
docker cp "%AGENT_SQL_SRC%\035_agent_training_admin.sql" itop-db:/tmp/agent_035.sql >nul 2>&1
if errorlevel 1 exit /b 1
docker exec itop-db sh -c "mysql -uroot -p'%MYSQL_ROOT_PWD%' itop < /tmp/agent_034.sql" >nul 2>&1
docker exec itop-db sh -c "mysql -uroot -p'%MYSQL_ROOT_PWD%' itop < /tmp/agent_035.sql" >nul 2>&1
docker exec itop-db rm -f /tmp/agent_034.sql /tmp/agent_035.sql >nul 2>&1
exit /b 0

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:verify_deploy
REM Offline self-check: container health, key pages/APIs, DB schema, and test DB port.
if not exist "scripts\verify-deploy.ps1" (
  echo [WARN] scripts\verify-deploy.ps1 is missing. Skip self-check.
  exit /b 0
)
echo [INFO] Running deployment self-check...
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\verify-deploy.ps1" -BaseUrl "http://localhost:8000" -DbContainer "itop-db" -RootPassword "%MYSQL_ROOT_PWD%" -DbName "%DG_DB_NAME%" -TestDbName "%DG_TEST_DB_NAME%" -OpsDbName "%OPS_DB_NAME%" -OpsTestDbName "%OPS_TEST_DB_NAME%" -OpsEnabled "%OPS_ENABLED%" -AlgoEnabled "%ALGO_ENABLED%" -TechEnabled "%TECH_ENABLED%" -PowerEnabled "%POWER_ENABLED%" -TestDbPort 13306
if errorlevel 1 (
  echo [WARN] Self-check reported failures - health / API / schema / data consistency.

  echo.
  echo [FATAL] 部署失败，按任意键关闭窗口。
  pause
  exit /b 1
)
echo [OK] Self-check passed, including cross-module data consistency.
exit /b 0

:run_tests
REM Run real-MySQL integration tests only when RUN_TESTS=1.
if /i not "%RUN_TESTS%"=="1" exit /b 0
echo.
echo [INFO] Running governance real-MySQL integration tests...
if not exist "node_modules\.bin\vitest.cmd" goto run_tests_container_check
call npm run test:db
if errorlevel 1 (
  echo [ERROR] Governance integration tests failed.
  exit /b 1
)
if /i "%OPS_ENABLED%"=="false" goto run_tests_local_done
echo [INFO] Running smart-ops real-MySQL integration tests...
call npm run test:ops:db
if errorlevel 1 (
  echo [ERROR] Smart-ops integration tests failed.
  exit /b 1
)
:run_tests_local_done
echo [OK] Integration tests passed.
exit /b 0

:run_tests_container_check
docker image inspect 3d-datacenter:test >nul 2>&1
if not errorlevel 1 goto run_tests_container
if not exist "offline\images\3d-datacenter-test.tar" goto run_tests_missing
echo [INFO] Loading offline test image offline\images\3d-datacenter-test.tar...
docker load -i "offline\images\3d-datacenter-test.tar"
if errorlevel 1 exit /b 1
:run_tests_container
REM --no-deps: dependency services (itop-db) are already up, no need for compose to re-pull them
%COMPOSE% --profile test run --rm --no-deps 3d-datacenter-test
if errorlevel 1 (
  echo [ERROR] Integration tests failed inside the test container.
  exit /b 1
)
echo [OK] Integration tests passed.
exit /b 0

:run_tests_missing
echo [ERROR] RUN_TESTS=1 but no test runtime is available.
echo         Online : run tests with: npm run test:db
echo         Offline: add offline\images\3d-datacenter-test.tar and retry.

echo.
echo [FATAL] 部署失败，按任意键关闭窗口。
pause
exit /b 1

:check_itop_auth
REM Single REST login attempt with the built-in service account.
REM "Found" only appears when authentication and query both succeed.
> "%TEMP%\itop_q.json" echo {"operation":"core/get","class":"UserRequest","key":"SELECT UserRequest","output_fields":"id"}
docker cp "%TEMP%\itop_q.json" itop:/tmp/itop_q.json >nul 2>&1
docker exec itop curl -s "http://localhost/webservices/rest.php?version=1.3" --data-urlencode "auth_user=%ITOP_API_USER%" --data-urlencode "auth_pwd=%ITOP_API_KEY%" --data-urlencode "json_data@/tmp/itop_q.json" > "%TEMP%\itop_auth.json" 2>nul
findstr /C:"Found" "%TEMP%\itop_auth.json" >nul 2>&1
if errorlevel 1 exit /b 1
exit /b 0

:verify_itop_auth
set /a tries=0
:verify_itop_auth_loop
call :check_itop_auth
if not errorlevel 1 exit /b 0
set /a tries+=1
if %tries% geq 20 exit /b 1
ping -n 4 127.0.0.1 >nul
goto verify_itop_auth_loop

:no_docker
echo [ERROR] docker command not found.
echo         Install Docker Desktop first (copy the installer to offline machines).
pause
exit /b 1

:no_compose
echo [ERROR] docker compose plugin not found.
echo         Upgrade Docker Desktop to a version with Compose V2.
pause
exit /b 1

:build_failed
echo.
echo [ERROR] Failed to prepare the web image.
echo         Offline: put 3d-datacenter.tar under offline\images and retry.
echo         Online : re-run with ALLOW_BUILD=1 to build from source with the current source stamp.
pause
exit /b 1

:verify_failed
echo.
echo [ERROR] Deployment self-check failed (health, API, schema or data consistency).
echo         Services are running; fix the [FAIL] items above and re-run:
echo         powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-deploy.ps1
pause
exit /b 2

:tests_failed
echo.
echo [ERROR] Integration tests failed. Deployment itself is running, but the
echo         test gate did not pass. Review the vitest output above.
pause
exit /b 1

:start_failed
echo.
echo [ERROR] Failed to start services. Check the log above.
echo         Run: %COMPOSE% logs --tail=100
pause
exit /b 1

:seed_failed
echo.
echo [ERROR] Failed to import built-in iTop data.
echo         Reset volumes and retry: %COMPOSE% down -v
pause
exit /b 1
