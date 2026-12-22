param(
  [string]$Version = "",
  [string]$Notes = "",
  [switch]$SkipZip
)

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$BuildDir = $PSScriptRoot
$DistRoot = Join-Path $Root "dist"
$ReleaseDir = Join-Path $DistRoot "CentralZap24h"
$PkgPath = Join-Path $Root "package.json"

# 0. Resolve version from package.json (or bump it if -Version was passed)
$pkgObj = Get-Content $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Version) {
  $cleanVer = $Version.Trim().TrimStart('v', 'V')
  if ($cleanVer -notmatch '^\d+\.\d+\.\d+$') {
    throw "Versão inválida '$Version'. Use o formato X.Y.Z (ex.: 1.2.0)."
  }
  $pkgObj.version = $cleanVer
  $pkgJson = $pkgObj | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($PkgPath, $pkgJson, (New-Object System.Text.UTF8Encoding($false)))
  $AppVersion = $cleanVer
} else {
  $AppVersion = [string]$pkgObj.version
  if (-not $AppVersion) { $AppVersion = "1.1.0" }
}

$SetupPath = Join-Path $DistRoot "CentralZap24h-Setup-$AppVersion.exe"
$ManifestPath = Join-Path $DistRoot "latest.json"
$ZipPath = Join-Path $DistRoot "CentralZap24h-Windows.zip"

$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $Csc)) {
  throw "Compilador C# (.NET Framework) não encontrado em $Csc"
}

$NodeExe = (Get-Command node).Source
if (-not (Test-Path $NodeExe)) {
  throw "node.exe não encontrado no PATH."
}

$MakeNsis = @(
  "C:\Program Files (x86)\NSIS\makensis.exe",
  "C:\Program Files\NSIS\makensis.exe",
  (Join-Path $BuildDir "tools\nsis\makensis.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $MakeNsis) {
  $cmd = Get-Command makensis -ErrorAction SilentlyContinue
  if ($cmd) { $MakeNsis = $cmd.Source }
}

Write-Host "=== CentralZap 24h Release Builder v$AppVersion ==="

Write-Host "1/6 Sincronizando versão v$AppVersion e gerando ícone app.ico..."
$launcherPath = Join-Path $BuildDir "Launcher.cs"
$launcherSrc = Get-Content $launcherPath -Raw -Encoding UTF8
$launcherSrc = [regex]::Replace($launcherSrc, '\[assembly: AssemblyVersion\("[^"]+"\)\]', "[assembly: AssemblyVersion(`"$AppVersion.0`")]")
$launcherSrc = [regex]::Replace($launcherSrc, '\[assembly: AssemblyFileVersion\("[^"]+"\)\]', "[assembly: AssemblyFileVersion(`"$AppVersion.0`")]")
Set-Content -Path $launcherPath -Value $launcherSrc -Encoding UTF8 -NoNewline

$IconPath = Join-Path $BuildDir "app.ico"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $BuildDir "make-icon.ps1") -OutPath $IconPath

Write-Host "2/6 Limpando pasta de distribuição..."
if (Test-Path $ReleaseDir) { Remove-Item -Recurse -Force $ReleaseDir }
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $ReleaseDir "runtime") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $ReleaseDir "app") | Out-Null

Write-Host "3/6 Compilando CentralZap24h.exe e WppToast.exe..."
$OutExe = Join-Path $ReleaseDir "CentralZap24h.exe"
& $Csc /nologo /target:winexe /optimize+ `
  "/win32icon:$IconPath" `
  "/out:$OutExe" `
  /r:System.Windows.Forms.dll `
  /r:System.Drawing.dll `
  $launcherPath

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutExe)) {
  throw "Falha ao compilar CentralZap24h.exe"
}

$ToastExe = Join-Path $Root "src\WppToast.exe"
& $Csc /nologo /target:winexe /optimize+ `
  "/out:$ToastExe" `
  /r:System.Windows.Forms.dll `
  /r:System.Drawing.dll `
  (Join-Path $BuildDir "WppToast.cs")

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $ToastExe)) {
  throw "Falha ao compilar WppToast.exe"
}

Write-Host "4/6 Empacotando aplicação e runtime Node.js portátil (sem dados pessoais)..."
Copy-Item -Force $NodeExe (Join-Path $ReleaseDir "runtime\node.exe")
Copy-Item -Force $PkgPath (Join-Path $ReleaseDir "app\package.json")
Copy-Item -Recurse -Force (Join-Path $Root "src") (Join-Path $ReleaseDir "app\src")
Copy-Item -Recurse -Force (Join-Path $Root "public") (Join-Path $ReleaseDir "app\public")

$nmSrc = Join-Path $Root "node_modules"
$nmDst = Join-Path $ReleaseDir "app\node_modules"
robocopy $nmSrc $nmDst /E /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
if ($LASTEXITCODE -gt 7) {
  throw "Falha ao copiar node_modules (robocopy exit $LASTEXITCODE)"
}

# Security leak audit inside dist\CentralZap24h before packaging
$leakFiles = Get-ChildItem -Path $ReleaseDir -Recurse -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match '\\(data|tokens)(\\|$)|\.sqlite|\.auth\.secret|\.master\.key|server\.log|update-config\.json|copilot-config\.json' }
if ($leakFiles -and $leakFiles.Count -gt 0) {
  throw "VAZAMENTO DETECTADO em $ReleaseDir : $($leakFiles[0].FullName)"
}

$readme = @"
CENTRALZAP 24H v$AppVersion — FOX PROTEGE
==============================================

INSTALAÇÃO RECOMENDADA:
Execute o instalador "CentralZap24h-Setup-$AppVersion.exe" (igual ao ID Pulse).
- Não precisa instalar Node.js.
- Requisito único: Google Chrome ou Microsoft Edge instalado no Windows.
- Em atualizações, todos os dados (usuários, conversas, auditoria e sessões WhatsApp)
  são 100% preservados automaticamente!

ATUALIZAÇÕES AUTOMÁTICAS:
No painel do CentralZap 24h (Minha Conta -> Atualizações) ou pelo ícone verde perto
do relógio (Verificar Atualizações...), configure o repositório GitHub Releases para
baixar e instalar novas versões com 1 clique.

BACKUP:
Para fazer backup, basta copiar a pasta "data" (acessível pelo menu do ícone perto do relógio).
"@
Set-Content -Path (Join-Path $ReleaseDir "LEIA-ME.txt") -Value $readme -Encoding UTF8

# 5. Compile Official NSIS Setup EXE + generate latest.json manifest
if ($MakeNsis) {
  Write-Host "5/6 Compilando Instalador Oficial NSIS (CentralZap24h-Setup-$AppVersion.exe)..."
  if (Test-Path $SetupPath) { Remove-Item -Force $SetupPath }
  $nsiFile = Join-Path $BuildDir "installer.nsi"
  & $MakeNsis /INPUTCHARSET UTF8 /V2 "/DAPP_VERSION=$AppVersion" "/DSOURCE_DIR=$ReleaseDir" "/DOUT_FILE=$SetupPath" "/DICON_FILE=$IconPath" $nsiFile
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $SetupPath)) {
    throw "Falha ao compilar instalador NSIS (exit $LASTEXITCODE)"
  }

  $setupItem = Get-Item $SetupPath
  $sha256 = (Get-FileHash -Path $SetupPath -Algorithm SHA256).Hash.ToLower()
  $releaseNotes = if ($Notes) { $Notes } else { "CentralZap 24h v$AppVersion — Melhorias de desempenho, segurança e passagem de plantão." }
  $manifest = [ordered]@{
    version    = $AppVersion
    product    = "CentralZap 24h"
    publisher  = "Fox Protege"
    file       = $setupItem.Name
    size       = $setupItem.Length
    sha256     = $sha256
    releasedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    notes      = $releaseNotes
  }
  $manifestJson = $manifest | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($ManifestPath, $manifestJson, (New-Object System.Text.UTF8Encoding($false)))
} else {
  Write-Warning "NSIS (makensis.exe) não encontrado — pulando geração do Setup.exe."
}

# 6. Also build portable ZIP backup (with zero-leak check)
if (-not $SkipZip) {
  Write-Host "6/6 Gerando pacote ZIP portátil..."
  if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($ReleaseDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

  $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  $zipLeaks = @($zip.Entries | Where-Object { $_.FullName -match '(^|/|\\)(data|tokens)(/|\\)|\.sqlite|\.auth\.secret|\.master\.key|server\.log|update-config\.json|copilot-config\.json' })
  $zip.Dispose()
  if ($zipLeaks.Count -gt 0) {
    throw "VAZAMENTO DETECTADO no ZIP: $($zipLeaks[0].FullName)"
  }
}

$exeSize = [math]::Round((Get-Item $OutExe).Length / 1KB, 1)
Write-Host ""
Write-Host "=============================================="
Write-Host "BUILD v$AppVersion CONCLUIDO COM SUCESSO! (LEAKS: 0)"
Write-Host "Launcher   : $OutExe ($exeSize KB)"
if (Test-Path $SetupPath) {
  $setupMB = [math]::Round((Get-Item $SetupPath).Length / 1MB, 2)
  Write-Host "Setup NSIS : $SetupPath ($setupMB MB)"
  Write-Host "Manifest   : $ManifestPath"
}
if (-not $SkipZip -and (Test-Path $ZipPath)) {
  $zipMB = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
  Write-Host "Pacote ZIP : $ZipPath ($zipMB MB)"
}
Write-Host "=============================================="
