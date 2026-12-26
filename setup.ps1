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

function Test-PortableFfmpeg($folder) {
    $exe = Join-Path $folder 'bin\ffmpeg.exe'
    (Test-Ffmpeg $exe) -and
        (Get-FileHash -LiteralPath $exe).Hash -eq '1326DDE4C84FF1F96FE6B8916C5BED29E163E9B5DCCF995F6F3DB069D143EC5E' -and
        (Get-FileHash -LiteralPath (Join-Path $folder 'bin\ffprobe.exe')).Hash -eq 'B49CCC7C6547B141AD5A2F6EC69CC04323D7133D7704D70B331B904C63EECB07'
}

if (!(Get-Command node.exe -ErrorAction SilentlyContinue) -or !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'Install Node.js 24 or newer from https://nodejs.org/en/download, then run Setup Cinematics.cmd again.'
}
node.exe -e "if (Number(process.versions.node.split('.')[0]) < 24) process.exitCode = 1"
if ($LASTEXITCODE -ne 0) { throw 'Upgrade to Node.js 24 or newer, then run Setup Cinematics.cmd again.' }

$toolsDir = Join-Path $PSScriptRoot '.tools'
$stock = Join-Path $toolsDir 'hlae-2.194.0'
$pov = Join-Path $toolsDir 'hlae-pov-2.194.0'
$ffmpeg = Join-Path $toolsDir 'ffmpeg'
$boiler = Join-Path $toolsDir 'boiler-writter-1.7.0'
$povHook = Join-Path $pov 'x64\AfxHookSource2.dll'
$povHookHash = 'b84654f847189720acbc436c6ee4d9817024875672835a4ef9fb369e05f56301'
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

    if (!(Test-Path -LiteralPath (Join-Path $boiler 'boiler-writter.exe')) -or
        !(Test-Path -LiteralPath (Join-Path $boiler 'steam_api64.dll')) -or
        !(Test-Path -LiteralPath (Join-Path $boiler 'steam_appid.txt'))) {
        $helper = Join-Path $staging 'boiler'
        Expand-VerifiedArchive 'https://github.com/akiver/boiler-writter/releases/download/v1.7.0/boiler-writter-win-1.7.0.zip' `
            'eda6ce361215c4c0427332e55811ffd621755b264ae7df0f5385ef5916331141' $helper
        Install-ToolFolder (Join-Path $helper 'bin') $boiler
    }

    if (!(Test-Hlae $stock)) {
        $stagedStock = Join-Path $staging 'stock'
        Expand-VerifiedArchive 'https://github.com/advancedfx/advancedfx/releases/download/v2.194.0/hlae_2_194_0.zip' `
            '82c3d4649ffcf9de93e1bc266061299280489ff465f9f2e6a38ac1877386eda1' $stagedStock
        if (!(Test-Hlae $stagedStock)) { throw 'The HLAE archive did not contain the expected files.' }
        Install-ToolFolder $stagedStock $stock
    }

    if (!(Test-Hlae $pov) -or
        (Get-FileHash -LiteralPath $povHook -Algorithm SHA256).Hash -ne $povHookHash) {
        $stagedPov = Join-Path $staging 'pov'
        Copy-Item -LiteralPath $stock -Destination $stagedPov -Recurse
        $povRelease = 'prerelease-120-9d808505d42a7c1383c8a071fe14283b6bc81c57'
        Expand-VerifiedArchive "https://github.com/WangChuDi/advancedfx/releases/download/$povRelease/AfxHookSource2-9d808505d42a-windows-x64.zip" `
            '92ae295bd9e4fb29fcbf88e96b4284e0d4d91a8bf14e73645216b07d5e4f924a' (Join-Path $stagedPov 'x64')
        $stagedHook = Join-Path $stagedPov 'x64\AfxHookSource2.dll'
        if ((Get-FileHash -LiteralPath $stagedHook -Algorithm SHA256).Hash -ne $povHookHash) {
            throw 'The installed DLL did not match the expected Native player HUD hook.'
        }
        Install-ToolFolder $stagedPov $pov
    }

    if (!$env:CINEMATICS_FFMPEG -and !(Test-PortableFfmpeg $ffmpeg)) {
        $ffmpegVersion = 'ffmpeg-8.1.2-essentials_build'
        Expand-VerifiedArchive "https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/$ffmpegVersion.zip" `
            'db580001caa24ac104c8cb856cd113a87b0a443f7bdf47d8c12b1d740584a2ec' $staging
        $stagedFfmpeg = Join-Path $staging $ffmpegVersion
        if (!(Test-PortableFfmpeg $stagedFfmpeg)) { throw 'The FFmpeg binaries did not match the expected build.' }
        Install-ToolFolder $stagedFfmpeg $ffmpeg
    }

    node.exe -e "const hud = require('./src/render').nativeHudStatus(); console.log(hud.warning || hud.reason || 'Native player HUD is ready.')"
    if ($LASTEXITCODE -ne 0) { throw 'Could not check the Native player HUD installation. See the error above.' }
    Write-Host 'Setup complete. Open Start Cinematics.cmd to launch the app.'
} finally {
    if ($staging -and (Test-Path -LiteralPath $staging -PathType Container)) {
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
    Pop-Location
}
