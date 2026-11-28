@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe /q node.exe
if errorlevel 1 (
  echo Install Node.js 24 or newer, then run this launcher again.
  pause
  exit /b 1
)
if not exist "node_modules\@laihoe\demoparser2\package.json" (
  echo Run npm.cmd install in this folder to install the demo parser.
  pause
  exit /b 1
)
node.exe app.js --open
set "launch_status=%ERRORLEVEL%"
popd
if not "%launch_status%"=="0" pause
exit /b %launch_status%
