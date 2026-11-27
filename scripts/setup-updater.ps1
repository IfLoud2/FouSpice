$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$KeyDir = Join-Path $HOME ".tauri"
$Key = Join-Path $KeyDir "fouspice.key"
$Conf = Join-Path $Root "src-tauri\tauri.conf.json"
$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "GitHub CLI (gh) introuvable : winget install GitHub.cli puis rouvre PowerShell" }

if (-not (Test-Path $Key)) {
    New-Item -ItemType Directory -Force -Path $KeyDir | Out-Null
    Write-Host "Generation de la cle de signature des mises a jour (choisis un mot de passe et garde-le)."
    Push-Location $Root
    npx tauri signer generate -w $Key
    Pop-Location
    if (-not (Test-Path $Key)) { throw "Cle non generee" }
} else {
    Write-Host "Cle existante reutilisee : $Key"
}

$Pub = (Get-Content "$Key.pub" -Raw).Trim()
$Utf8 = New-Object System.Text.UTF8Encoding $false
$Text = [IO.File]::ReadAllText($Conf)
$Text = [regex]::Replace($Text, '"pubkey":\s*"[^"]*"', "`"pubkey`": `"$Pub`"")
[IO.File]::WriteAllText($Conf, $Text, $Utf8)
Write-Host "Cle publique ecrite dans tauri.conf.json"

$Sec = Read-Host "Mot de passe de la cle (pour GitHub)" -AsSecureString
$Plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec))
Push-Location $Root
Get-Content $Key -Raw | gh secret set TAURI_SIGNING_PRIVATE_KEY
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Echec de gh secret set (depot GitHub cree ? gh auth login fait ?)" }
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --body $Plain
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Echec de gh secret set" }
Pop-Location
Write-Host "Secrets GitHub configures. Sauvegarde $Key hors de ce PC : sans elle, plus aucune mise a jour possible pour les versions installees."
