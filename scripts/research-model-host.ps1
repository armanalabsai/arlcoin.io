# Runs the pinned research model on a strong Windows PC and gives the ARL validators an https
# address to reach it. One run does everything:
#   1. installs Ollama (from ollama.com) if it is missing,
#   2. downloads qwen2.5:7b-instruct and makes the "arl-research" model from it (temperature 0),
#   3. prints the weights' SHA-256 the validators pin,
#   4. opens a Cloudflare quick tunnel to it and prints the https address.
# Leave the window open: closing it closes the tunnel. Nothing here touches a wallet or a key.
#
# Usage (PowerShell):  irm <raw URL of this file> | iex

$ErrorActionPreference = "Stop"
$Model = "qwen2.5:7b-instruct"
$Work = Join-Path $env:LOCALAPPDATA "ARL-research-model"
New-Item -ItemType Directory -Force $Work | Out-Null
Write-Host "ARL research model host" -ForegroundColor Cyan

# 1. Ollama
$ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $ollama) {
  $setup = Join-Path $Work "OllamaSetup.exe"
  Write-Host "Ollama indiriliyor (yaklasik 1,8 GB)..."
  Invoke-WebRequest -UseBasicParsing "https://ollama.com/download/OllamaSetup.exe" -OutFile $setup
  $sig = Get-AuthenticodeSignature $setup
  if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notmatch "Ollama Inc") {
    throw "Ollama kurulum dosyasinin imzasi gecersiz; kurulmadi."
  }
  Start-Process $setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait
  $ollama = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
}
try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://127.0.0.1:11434/api/version | Out-Null }
catch { Start-Process $ollama -ArgumentList "serve" -WindowStyle Hidden; Start-Sleep -Seconds 5 }

# 2. Model
Write-Host "Model indiriliyor: $Model (yaklasik 4,7 GB)..."
& $ollama pull $Model
$modelfile = Join-Path $Work "Modelfile"
Set-Content -Encoding ascii $modelfile "FROM $Model`nPARAMETER temperature 0`nPARAMETER seed 0"
& $ollama create arl-research -f $modelfile

# 3. Weights hash (the GGUF layer of the model's manifest)
$manifestDir = Join-Path $env:USERPROFILE ".ollama\models\manifests\registry.ollama.ai\library\qwen2.5"
$tag = $Model.Split(":")[1]
$manifest = Get-Content (Join-Path $manifestDir $tag) | ConvertFrom-Json
$weights = ($manifest.layers | Where-Object { $_.mediaType -eq "application/vnd.ollama.image.model" }).digest -replace "^sha256:", ""

# 4. Tunnel
$cf = Join-Path $Work "cloudflared.exe"
if (-not (Test-Path $cf)) {
  Write-Host "cloudflared indiriliyor..."
  Invoke-WebRequest -UseBasicParsing "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $cf
}
Write-Host ""
Write-Host "Model hazir. Asagidaki iki bilgiyi ARL sohbetine yapistirin:" -ForegroundColor Green
Write-Host "  Model agirlik SHA-256: $weights" -ForegroundColor Yellow
Write-Host "  Adres: birazdan asagida 'https://....trycloudflare.com' olarak gorunecek" -ForegroundColor Yellow
Write-Host "Bu pencereyi acik birakin; kapatirsaniz baglanti kapanir." -ForegroundColor Cyan
& $cf tunnel --url http://127.0.0.1:11434 --http-host-header localhost
