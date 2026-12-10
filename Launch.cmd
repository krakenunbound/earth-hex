@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Earth / Hex

set "URL=http://localhost:3000"

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.13 or newer is required.
  echo Install it from https://nodejs.org, then run this file again.
  pause
  exit /b 1
)

for /f "tokens=1" %%V in ('node -p "process.versions.node"') do set "NODE_VERSION=%%V"
for /f "tokens=1,2,3 delims=." %%A in ("%NODE_VERSION%") do (
  set "NODE_MAJOR=%%A"
  set "NODE_MINOR=%%B"
  set "NODE_PATCH=%%C"
)
if %NODE_MAJOR% LSS 22 goto node_version_error
if %NODE_MAJOR% EQU 22 if %NODE_MINOR% LSS 13 goto node_version_error

where npm >nul 2>&1
if errorlevel 1 (
  echo npm is required but was not found.
  echo Reinstall Node.js from https://nodejs.org, then run this file again.
  pause
  exit /b 1
)

if not exist "package.json" (
  echo Launch.cmd must stay in the Earth-Hex folder.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Installing dependencies...
  call npm ci
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)

echo Starting Earth / Hex
echo Browser opens at %URL% when the server is ready.
echo Close this window to stop the app.

start "Earth-Hex-open" /min powershell -NoProfile -WindowStyle Hidden -Command ^
  "$u='%URL%'; for ($i=0; $i -lt 90; $i++) { try { $r=Invoke-WebRequest -UseBasicParsing $u -TimeoutSec 2; if ($r.StatusCode -ge 200) { Start-Process $u; exit 0 } } catch {} Start-Sleep -Seconds 1 }; Start-Process $u"

call npm run dev
set "ERR=%ERRORLEVEL%"
if not "%ERR%"=="0" (
  echo Server exited with code %ERR%.
  pause
)
exit /b %ERR%

:node_version_error
echo Node.js %NODE_VERSION% found. Earth / Hex requires Node.js 22.13 or newer.
echo Install the current LTS version from https://nodejs.org, then run this file again.
pause
exit /b 1
