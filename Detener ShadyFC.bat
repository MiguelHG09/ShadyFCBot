@echo off
title Detener ShadyFC
echo Cerrando motor de IA local (liberando VRAM) y servidor de ShadyFC...

taskkill /F /IM llama-server.exe >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3847 " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

echo Listo. ShadyFC se ha cerrado por completo.
timeout /t 2 >nul
