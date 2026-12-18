@echo off
title 3D-DataCenter Docker Stop
cd /d "%~dp0"

echo ============================================================
echo    3D-DataCenter - Docker Service Stop
echo ============================================================
echo.

docker info >nul 2>&1
if errorlevel 1 (
  echo [INFO] Docker engine is not running, the container is already stopped.
  pause
  exit /b 0
)

echo [INFO] Stopping and removing container 3d-datacenter ...
docker compose down
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to stop. See logs above.
) else (
  echo.
  echo [OK] Stopped. Image 3d-datacenter:local is kept, next start needs no rebuild.
  echo [TIP] To remove the image completely: docker rmi 3d-datacenter:local
)
echo.
pause
