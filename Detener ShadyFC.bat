@echo off
title Detener ShadyFC
echo Cerrando motor de IA local (liberando VRAM) y servidor de ShadyFC...

rem 1. El vigilante (para que no vuelva a abrir el servidor) y el proceso anti-suspension de Windows
powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (($_.Name -eq 'node.exe' -and $_.CommandLine -like '*--supervisor*') -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*SleepGuard*')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
if exist "%~dp0data\supervisor.lock" del /q "%~dp0data\supervisor.lock" >nul 2>&1

rem 2. Motor de IA y servidor
taskkill /F /IM llama-server.exe >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3847 " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

echo Listo. ShadyFC se ha cerrado por completo.
timeout /t 2 >nul
