@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe /q node.exe
if errorlevel 1 (
  echo Install Node.js 24 or newer, then run this launcher again.
  pause
  exit /b 1
)
for %%D in ("node_modules\@laihoe\demoparser2\package.json" "node_modules\ws\package.json") do (
  if not exist %%D (
    echo Run Setup Cinematics.cmd first, or run npm.cmd install for demo analysis only.
    pause
    exit /b 1
  )
)
node.exe app.js --open
set "launch_status=%ERRORLEVEL%"
popd
if not "%launch_status%"=="0" pause
exit /b %launch_status%
