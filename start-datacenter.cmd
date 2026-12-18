@echo off
title 3D-DataCenter Docker Launcher
cd /d "%~dp0"

echo ============================================================
echo    3D-DataCenter - Docker One-Click Deployment
echo ============================================================
echo.

REM ---------- 1. Check docker CLI ----------
where docker >nul 2>&1
if errorlevel 1 (
  echo [ERROR] docker command not found. Please install Docker Desktop first:
  echo         https://www.docker.com/products/docker-desktop/
  pause
  exit /b 1
)

REM ---------- 2. Make sure Docker engine is running ----------
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready

echo [INFO] Docker engine is not running, trying to start Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
  start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
) else (
  echo [ERROR] Docker Desktop was not found. Please install it first.
  pause
  exit /b 1
)

echo [INFO] Waiting for Docker engine - up to 180 seconds...
set /a waited=0
:wait_loop
ping -n 4 127.0.0.1 >nul
set /a waited+=3
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
if %waited% geq 180 (
  echo [ERROR] Timed out waiting for Docker engine. Open Docker Desktop manually and retry.
  pause
  exit /b 1
)
goto wait_loop

:docker_ready
echo [OK] Docker engine is ready.
echo.

REM ---------- 3. Build image and start container ----------
echo [INFO] Building image and starting container...
echo        First build takes about 5-15 minutes. Please be patient.
echo.
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo [ERROR] Build or start failed. See logs above or the deployment guide in the docs folder.
  pause
  exit /b 1
)

REM ---------- 4. Wait for health check ----------
echo.
echo [INFO] Waiting for service health check...
set /a waited=0
:health_loop
ping -n 4 127.0.0.1 >nul
set /a waited+=3
for /f "delims=" %%s in ('docker inspect --format="{{.State.Health.Status}}" 3d-datacenter 2^>nul') do set "health=%%s"
if "%health%"=="healthy" goto healthy
if %waited% geq 120 (
  echo [WARN] Health check timed out. The container may still be starting.
  echo        Check http://localhost:8000 or run: docker logs -f 3d-datacenter
  goto open_browser
)
goto health_loop

:healthy
echo [OK] Service is healthy.
echo.

:open_browser
echo [OK] Deployment done. Opening http://localhost:8000 ...
start http://localhost:8000
echo.
echo ------------------------------------------------------------
echo   URL:      http://localhost:8000
echo   Login:    admin / ant.design   or   user / ant.design
echo   Logs:     docker logs -f 3d-datacenter
echo   Stop:     double-click stop-datacenter.cmd
echo   Guide:    see the deployment guide in the docs folder
echo ------------------------------------------------------------
echo.
pause
