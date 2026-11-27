$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Key = Join-Path $HOME ".tauri\fouspice.key"
if (-not (Test-Path $Key)) { throw "Cle absente : lance d'abord npm run setup:updater" }
$Sec = Read-Host "Mot de passe de la cle" -AsSecureString
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $Key -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec))
Push-Location $Root
npm run tauri build
Pop-Location
Get-ChildItem (Join-Path $Root "src-tauri\target\release\bundle\nsis") -Filter *.exe | ForEach-Object { Write-Host "Installeur : $($_.FullName)" }
