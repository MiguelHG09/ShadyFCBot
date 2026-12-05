@echo off
title Actualizar ShadyFC desde GitHub
cd /d "%~dp0"

echo ==============================================================
echo   Verificando actualizaciones de ShadyFC en GitHub...
echo   (Tus guias, tono, sesion WhatsApp y modelo Qwen NO se tocan)
echo ==============================================================

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; " ^
  "$repo=''; " ^
  "if (Test-Path 'repo-config.json') { $repo=(Get-Content 'repo-config.json' -Raw | ConvertFrom-Json).repo }; " ^
  "if (-not $repo) { Write-Host '[AVISO] Configura primero el nombre del repositorio en repo-config.json o desde la interfaz.' -ForegroundColor Yellow; exit 1 }; " ^
  "$m = [regex]::Match($repo.Trim(), '^(?:https?://github\.com/)?([^/\s]+)/([^/\s]+?)(?:\.git)?$'); " ^
  "if (-not $m.Success) { Write-Host '[ERROR] Formato de repo invalido.' -ForegroundColor Red; exit 1 }; " ^
  "$slug = $m.Groups[1].Value + '/' + $m.Groups[2].Value; " ^
  "$localVer = if (Test-Path 'version.json') { (Get-Content 'version.json' -Raw | ConvertFrom-Json).version } else { '0.0.0' }; " ^
  "$remoteJson = Invoke-RestMethod -Uri ('https://raw.githubusercontent.com/' + $slug + '/main/version.json?t=' + [DateTimeOffset]::Now.ToUnixTimeSeconds()); " ^
  "if ($remoteJson.version -eq $localVer) { Write-Host ('Ya tenes la ultima version instalada: v' + $localVer) -ForegroundColor Green; exit 0 }; " ^
  "Write-Host ('Descargando nueva version v' + $remoteJson.version + ' (actual v' + $localVer + ')...') -ForegroundColor Cyan; " ^
  "if (Test-Path 'data\shadyfc.sqlite') { New-Item -ItemType Directory -Force -Path 'data\backups' | Out-Null; Copy-Item 'data\shadyfc.sqlite' ('data\backups\pre-update-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sqlite') -Force }; " ^
  "$tmpZip = Join-Path $env:TEMP 'shadyfc-gh-update.zip'; $tmpExt = Join-Path $env:TEMP 'shadyfc-gh-ext'; " ^
  "Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue; Remove-Item $tmpExt -Recurse -Force -ErrorAction SilentlyContinue; " ^
  "& curl.exe -fL -o $tmpZip ('https://github.com/' + $slug + '/archive/refs/heads/main.zip'); " ^
  "Expand-Archive -Path $tmpZip -DestinationPath $tmpExt -Force; " ^
  "$inner = Get-ChildItem $tmpExt | Select-Object -First 1; " ^
  "foreach ($dir in @('dist-server','dist-public','public','scripts')) { $s = Join-Path $inner.FullName $dir; if (Test-Path $s) { Copy-Item $s -Destination . -Recurse -Force } }; " ^
  "foreach ($f in @('version.json','repo-config.json','Abrir ShadyFC.vbs','Actualizar ShadyFC.bat','Detener ShadyFC.bat')) { $sf = Join-Path $inner.FullName $f; if (Test-Path $sf) { Copy-Item $sf -Destination . -Force } }; " ^
  "Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue; Remove-Item $tmpExt -Recurse -Force -ErrorAction SilentlyContinue; " ^
  "Write-Host ('Actualizado exitosamente a v' + $remoteJson.version + '!') -ForegroundColor Green"

if %errorlevel% equ 0 (
    call "%~dp0Detener ShadyFC.bat" >nul 2>&1
    cscript //nologo "%~dp0Abrir ShadyFC.vbs"
)
pause
