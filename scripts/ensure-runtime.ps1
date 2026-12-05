$ErrorActionPreference = "Stop"
$rootDir = Split-Path -Parent $PSScriptRoot
$nodeDir = Join-Path $rootDir "runtime\node"
$nodeExe = Join-Path $nodeDir "node.exe"
$llmDir  = Join-Path $rootDir "runtime\llm"
$llamaExe = Join-Path $llmDir "llama-server.exe"

if (-not (Test-Path $nodeExe)) {
    Write-Host "==========================================================" -ForegroundColor Cyan
    Write-Host "  Primera ejecucion: Descargando Node portable (~30 MB)..." -ForegroundColor Cyan
    Write-Host "==========================================================" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
    & curl.exe -fL -o $nodeExe "https://nodejs.org/dist/v22.14.0/win-x64/node.exe"
}

if (-not (Test-Path $llamaExe)) {
    Write-Host "==========================================================" -ForegroundColor Cyan
    Write-Host "  Primera ejecucion: Descargando motor GPU Vulkan (~31 MB)..." -ForegroundColor Cyan
    Write-Host "==========================================================" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $llmDir | Out-Null
    $zipTmp = Join-Path $env:TEMP "shadyfc-llama-vulkan.zip"
    & curl.exe -fL -o $zipTmp "https://github.com/ggml-org/llama.cpp/releases/download/b11172/llama-b11172-bin-win-vulkan-x64.zip"
    Expand-Archive -Path $zipTmp -DestinationPath $llmDir -Force
    Remove-Item $zipTmp -Force -ErrorAction SilentlyContinue
}

Write-Host "Listo! Abriendo ShadyFC..." -ForegroundColor Green
