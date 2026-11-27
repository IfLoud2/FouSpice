$ErrorActionPreference = "Stop"
$Version = "47"
$Root = Split-Path -Parent $PSScriptRoot
$Dest = Join-Path $Root "src-tauri\ngspice"
$Archive = Join-Path $env:TEMP "ngspice-$Version`_dll_64.7z"
$Url = "https://sourceforge.net/projects/ngspice/files/ng-spice-rework/$Version/ngspice-$Version`_dll_64.7z/download"

$DllDir = Join-Path $Dest "Spice64_dll\dll-vs"

$SevenZip = @(
    (Get-Command 7z -ErrorAction SilentlyContinue).Source,
    "$env:ProgramFiles\7-Zip\7z.exe",
    "${env:ProgramFiles(x86)}\7-Zip\7z.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

function Expand-7z($File, $Out) {
    if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
    New-Item -ItemType Directory -Force -Path $Out | Out-Null
    if ($SevenZip) {
        & $SevenZip x $File "-o$Out" -y | Out-Null
    } else {
        & tar.exe -xf $File -C $Out
        if ($LASTEXITCODE -ne 0) { throw "Impossible d'extraire $File : installe 7-Zip (winget install 7zip.7zip) puis relance." }
    }
}

function Add-Runtime-Dlls {
    if ((Test-Path (Join-Path $DllDir "sndfile.dll")) -and (Test-Path (Join-Path $DllDir "samplerate.dll"))) { return }
    $ConsArchive = Join-Path $env:TEMP "ngspice-$Version`_64.7z"
    $ConsUrl = "https://sourceforge.net/projects/ngspice/files/ng-spice-rework/$Version/ngspice-$Version`_64.7z/download"
    Write-Host "Recuperation des DLL dependantes (sndfile, samplerate)..."
    & curl.exe -L --fail -o $ConsArchive $ConsUrl
    if ($LASTEXITCODE -ne 0) { throw "Echec du telechargement : $ConsUrl" }
    $ConsTmp = Join-Path $env:TEMP "ngspice-cons-$Version"
    Expand-7z $ConsArchive $ConsTmp
    $Bin = Get-ChildItem -Path $ConsTmp -Recurse -Filter sndfile.dll | Select-Object -First 1
    if (-not $Bin) { throw "sndfile.dll introuvable dans $ConsUrl" }
    Get-ChildItem -Path $Bin.Directory.FullName -Filter *.dll |
        Where-Object { $_.Name -ne "ngspice.dll" -and -not (Test-Path (Join-Path $DllDir $_.Name)) } |
        ForEach-Object { Copy-Item $_.FullName $DllDir; Write-Host "  + $($_.Name)" }
    Remove-Item -Recurse -Force $ConsTmp
}

if (Test-Path (Join-Path $DllDir "ngspice.dll")) {
    Add-Runtime-Dlls
    Write-Host "ngspice pret dans $DllDir"
    exit 0
}

Write-Host "Telechargement de ngspice $Version..."
& curl.exe -L --fail -o $Archive $Url
if ($LASTEXITCODE -ne 0) { throw "Echec du telechargement : $Url" }

New-Item -ItemType Directory -Force -Path $Dest | Out-Null
$Tmp = Join-Path $env:TEMP "ngspice-extract-$Version"
Expand-7z $Archive $Tmp

$Dll = Get-ChildItem -Path $Tmp -Recurse -Filter ngspice.dll | Select-Object -First 1
if (-not $Dll) { throw "ngspice.dll introuvable dans l'archive" }
$SpiceRoot = $Dll.Directory.Parent.FullName
Copy-Item -Recurse -Force $SpiceRoot (Join-Path $Dest "Spice64_dll")
Remove-Item -Recurse -Force $Tmp

$Final = Join-Path $Dest "Spice64_dll\dll-vs\ngspice.dll"
if (-not (Test-Path $Final)) {
    $Found = Get-ChildItem -Path (Join-Path $Dest "Spice64_dll") -Recurse -Filter ngspice.dll | Select-Object -First 1
    New-Item -ItemType Directory -Force -Path (Split-Path $Final) | Out-Null
    Copy-Item $Found.FullName $Final
}
Add-Runtime-Dlls
Write-Host "OK : $Final"
