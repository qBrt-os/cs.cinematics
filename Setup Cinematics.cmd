@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0setup.ps1"
set "setup_status=%ERRORLEVEL%"
pause
exit /b %setup_status%
