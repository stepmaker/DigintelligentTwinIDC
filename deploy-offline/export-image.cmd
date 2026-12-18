@echo off
title 3D-DataCenter Offline Image Export
cd /d "%~dp0\.."

echo ============================================================
echo    3D-DataCenter - Export Offline Deploy Image
echo ============================================================
echo.

where docker >nul 2>&1
if errorlevel 1 (
  echo [ERROR] docker command not found. Please install Docker Desktop first.
  pause
  exit /b 1
)

REM ---------- 1. Make sure the image exists locally ----------
docker image inspect 3d-datacenter:local >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Image 3d-datacenter:local not found.
  echo         Build it first on an online machine:
  echo         double-click 3D-datacenter-one-click-start.cmd
  pause
  exit /b 1
)

REM ---------- 2. Export image to tar ----------
if not exist "deploy-offline" mkdir "deploy-offline"

echo [INFO] Exporting image to deploy-offline\3d-datacenter-image.tar ...
echo        This may take 1-3 minutes.
docker save -o "deploy-offline\3d-datacenter-image.tar" 3d-datacenter:local
if errorlevel 1 (
  echo [ERROR] Export failed. Check disk space and retry.
  pause
  exit /b 1
)

echo.
echo [OK] Export done.
echo.
echo   ============  Offline package (copy to the target machine)  ============
echo.
echo   REQUIRED:
echo     - deploy-offline\3d-datacenter-image.tar   (the image)
echo     - docker-compose.yml                       (service definition)
echo     - 3D-datacenter-one-click-start.cmd        (one-click launcher)
echo.
echo   PREREQUISITE on the target machine:
echo     - Docker Desktop installed  (installer exe must also be copied)
echo.
echo   On the offline machine, double-click 3D-datacenter-one-click-start.cmd
echo   It loads the tar image automatically and starts WITHOUT any network.
echo   =======================================================================
echo.
pause
