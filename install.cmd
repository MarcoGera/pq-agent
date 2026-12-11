@echo off
setlocal

rem Install [PQ] Agent dependencies (needed only once).
rem pushd on a UNC path automatically maps a temporary drive letter,
rem so npm install works even when the project is on \\server\share\...
set "APP=%~dp0"

if not exist "%APP%node_modules\electron\dist\electron.exe" (
  echo.
  echo  [PQ] Agent: installing dependencies with npm...
  echo.
  pushd "%APP%"
  call npm install
  popd
)

echo.
echo  [PQ] Agent: preparing the local copy for fast startup...
powershell -NoProfile -ExecutionPolicy Bypass -File "%APP%launch.ps1" -NoLaunch
echo.
pause
exit /b 0
