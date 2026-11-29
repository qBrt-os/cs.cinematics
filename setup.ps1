$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Expand-VerifiedArchive($url, $sha256, $destination) {
    $fileName = Split-Path -Leaf $url
    $archive = Join-Path $staging $fileName
    Write-Host "Downloading $fileName..."
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive -TimeoutSec 300
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha256) {
        throw "SHA-256 check failed for $fileName. Run Setup Cinematics.cmd again to retry."
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $destination -Force
}

function Install-ToolFolder($source, $destination) {
    $backup = $null
    if (Test-Path -LiteralPath $destination) {
        $backup = "$destination.backup-$([guid]::NewGuid().ToString('N'))"
        Move-Item -LiteralPath $destination -Destination $backup
    }
    try {
        [IO.Directory]::Move($source, $destination)
    } catch {
        if ($backup -and !(Test-Path -LiteralPath $destination)) {
            Move-Item -LiteralPath $backup -Destination $destination
        }
        throw
    }
    if ($backup) { Write-Host "Previous files saved to $backup" }
}

function Test-Hlae($folder) {
    (Test-Path -LiteralPath (Join-Path $folder 'HLAE.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $folder 'x64\AfxHookSource2.dll') -PathType Leaf)
}

function Test-Ffmpeg($exe) {
    (Test-Path -LiteralPath $exe -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $exe) 'ffprobe.exe') -PathType Leaf)
}

if (!(Get-Command node.exe -ErrorAction SilentlyContinue) -or !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js 24 or newer from https://nodejs.org/en/download, then run Setup Cinematics.cmd again.'
}
node.exe -e "if (Number(process.versions.node.split('.')[0]) < 24) process.exitCode = 1"
if ($LASTEXITCODE -ne 0) { throw 'Upgrade to Node.js 24 or newer, then run Setup Cinematics.cmd again.' }

$toolsDir = Join-Path $PSScriptRoot '.tools'
$stock = Join-Path $toolsDir 'hlae-2.193.2'
$pov = Join-Path $toolsDir 'hlae-pov-2.193.2'
$ffmpeg = Join-Path $toolsDir 'ffmpeg'
$povHook = Join-Path $pov 'x64\AfxHookSource2.dll'
$povHookHash = '6d3b9c5fb9a7a72b0a39e452993126adcfb15cf58326a0783157536d18cbfccb'
$staging = $null

Push-Location -LiteralPath $PSScriptRoot
try {
    Write-Host 'Installing Node.js dependencies...'
    npm.cmd install --no-package-lock --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. See the npm error above.' }

    if ($env:CINEMATICS_FFMPEG -and !(Test-Ffmpeg $env:CINEMATICS_FFMPEG)) {
        throw 'CINEMATICS_FFMPEG must point to ffmpeg.exe with ffprobe.exe beside it. Clear the override to install the portable copy.'
    }

    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $stagingPath = Join-Path $toolsDir ('.setup-' + [guid]::NewGuid().ToString('N'))
    $staging = (New-Item -ItemType Directory -Path $stagingPath).FullName

    if (!(Test-Hlae $stock)) {
        $stagedStock = Join-Path $staging 'stock'
        Expand-VerifiedArchive 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip' `
            '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86' $stagedStock
        if (!(Test-Hlae $stagedStock)) { throw 'The HLAE archive did not contain the expected files.' }
        Install-ToolFolder $stagedStock $stock
    }

    if (!(Test-Hlae $pov) -or
        (Get-FileHash -LiteralPath $povHook -Algorithm SHA256).Hash -ne $povHookHash) {
        $stagedPov = Join-Path $staging 'pov'
        Copy-Item -LiteralPath $stock -Destination $stagedPov -Recurse
        $povRelease = 'prerelease-111-078ab89d96a106fbd8ace449b1b77b4aa06009b1'
        Expand-VerifiedArchive "https://github.com/WangChuDi/advancedfx/releases/download/$povRelease/AfxHookSource2-078ab89d96a1-windows-x64.zip" `
            'c97ee055c781d665fe6c6d36d35454a8f88d092a903171885c1119a38550fe0e' (Join-Path $stagedPov 'x64')
        $stagedHook = Join-Path $stagedPov 'x64\AfxHookSource2.dll'
        if ((Get-FileHash -LiteralPath $stagedHook -Algorithm SHA256).Hash -ne $povHookHash) {
            throw 'The installed DLL did not match the expected Native player HUD hook.'
        }
        Install-ToolFolder $stagedPov $pov
    }

    if (!$env:CINEMATICS_FFMPEG -and !(Test-Ffmpeg (Join-Path $ffmpeg 'bin\ffmpeg.exe'))) {
        $ffmpegVersion = 'ffmpeg-8.1.2-essentials_build'
        Expand-VerifiedArchive "https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/$ffmpegVersion.zip" `
            'db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec' $staging
        $stagedFfmpeg = Join-Path $staging $ffmpegVersion
        if (!(Test-Ffmpeg (Join-Path $stagedFfmpeg 'bin\ffmpeg.exe'))) { throw 'The FFmpeg archive did not contain the expected files.' }
        Install-ToolFolder $stagedFfmpeg $ffmpeg
    }

    node.exe -e "const hud = require('./src/render').nativeHudStatus(); console.log(hud.available ? 'Native player HUD is ready.' : hud.reason)"
    if ($LASTEXITCODE -ne 0) { throw 'Could not check the Native player HUD installation. See the error above.' }
    Write-Host 'Setup complete. Open Start Cinematics.cmd to launch the app.'
} finally {
    if ($staging -and (Test-Path -LiteralPath $staging -PathType Container)) {
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
    Pop-Location
}
