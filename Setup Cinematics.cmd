@echo off
setlocal
pushd "%~dp0" || exit /b 1
(
  where.exe /q node.exe
  if not errorlevel 1 (
    node.exe src/update.js || (pause & exit /b 1)
  )
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "setup.ps1" || (pause & exit /b 1)
  pause
  exit /b 0
)
