@echo off
title ShadyFC - Panel de Control
cd /d "%~dp0"

if not exist "%~dp0data" mkdir "%~dp0data"

netstat -ano | findstr ":3847 " | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 goto OPEN_UI

set "NODE_BIN=%~dp0runtime\node\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

set "SERVER_SCRIPT=%~dp0dist-server\server.cjs"
if not exist "%SERVER_SCRIPT%" set "SERVER_SCRIPT=%~dp0dist-server\index.js"

echo ========================================================
echo   Iniciando ShadyFC Panel de Control...
echo   Direccion: http://127.0.0.1:3847
echo ========================================================

start "ShadyFC Server" /min cmd /c ""%NODE_BIN%" "%SERVER_SCRIPT%" > "%~dp0data\server.log" 2>&1"

set /a TRIES=0
:WAIT_LOOP
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":3847 " | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 goto OPEN_UI
set /a TRIES+=1
if %TRIES% LSS 12 goto WAIT_LOOP

echo.
echo [ERROR] El servidor no pudo iniciar en el puerto 3847.
if exist "%~dp0data\server.log" type "%~dp0data\server.log"
echo.
pause
exit /b 1

:OPEN_UI
where msedge >nul 2>&1
if %errorlevel%==0 (
    start "" msedge --app=http://127.0.0.1:3847
) else (
    start "" "http://127.0.0.1:3847"
)
exit /b 0
