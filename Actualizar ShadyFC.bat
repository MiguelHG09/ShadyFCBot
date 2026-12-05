@echo off
title Actualizar ShadyFC
cd /d "%~dp0"
set "NODE_BIN=%~dp0runtime\node\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

rem Todo va en un solo bloque: cmd lo lee completo antes de ejecutarlo,
rem asi la actualizacion puede reemplazar este mismo archivo sin romperlo.
(
  echo ==============================================================
  echo   Buscando actualizaciones de ShadyFC...
  echo   Tus guias, tono, sesion de WhatsApp y modelo NO se tocan.
  echo ==============================================================
  "%NODE_BIN%" "%~dp0dist-server\server.cjs" --update
  if errorlevel 2 (
    echo.
  ) else if errorlevel 1 (
    echo.
    echo [ERROR] No se pudo actualizar. Revisa el mensaje de arriba.
  ) else (
    echo Reiniciando ShadyFC...
    call "%~dp0Detener ShadyFC.bat" >nul 2>&1
    cscript //nologo "%~dp0Abrir ShadyFC.vbs"
  )
  pause
  exit /b
)
