@echo off
setlocal

rem Launch [PQ] Agent. The real logic (local cache + start) lives in launch.ps1,
rem so it also works when the project is on a network (UNC) path.
set "APP=%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%APP%launch.ps1" %*
exit /b %ERRORLEVEL%
