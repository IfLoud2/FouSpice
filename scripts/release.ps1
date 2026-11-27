param(
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$Notes = ""
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version attendue : X.Y.Z (ex. 0.2.0)" }
    git remote get-url origin *> $null
    if ($LASTEXITCODE -ne 0) { throw "Pas de depot GitHub (remote origin). Lance d'abord : gh repo create IfLoud2/FouSpice --public --source . --push" }
    if (git status --porcelain) { Write-Host "Modifications non commitees : elles seront incluses dans la version." }
    $Tag = "v$Version"
    if (git tag -l $Tag) { throw "Le tag $Tag existe deja" }

    $Utf8 = New-Object System.Text.UTF8Encoding $false
    $Set = {
        param($File, $Pattern, $Value)
        $Path = Join-Path $Root $File
        $Text = [IO.File]::ReadAllText($Path)
        $Text = ([regex]$Pattern).Replace($Text, $Value, 1)
        [IO.File]::WriteAllText($Path, $Text, $Utf8)
    }
    & $Set "package.json" '"version":\s*"[^"]+"' "`"version`": `"$Version`""
    & $Set "src-tauri\tauri.conf.json" '"version":\s*"[^"]+"' "`"version`": `"$Version`""
    & $Set "src-tauri\Cargo.toml" '(?m)^version = "[^"]+"' "version = `"$Version`""

    if (-not $Notes) { $Notes = Read-Host "Nouveautes (une ligne, Entree pour aucune)" }
    if (-not $Notes) { $Notes = "FouSpice $Version" }

    git add -A
    git commit -m "FouSpice $Version"
    git tag -a $Tag -m $Notes
    git push -u origin HEAD
    if ($LASTEXITCODE -ne 0) { throw "Echec du push de la branche" }
    git push origin $Tag
    if ($LASTEXITCODE -ne 0) { throw "Echec du push du tag $Tag" }
    Write-Host "Tag $Tag pousse. Compilation en cours sur GitHub (onglet Actions), puis publication dans Releases."
} finally {
    Pop-Location
}
