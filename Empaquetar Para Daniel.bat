@echo off
title Empaquetador ShadyFC para Drive y Updates
cd /d "%~dp0"

echo ==============================================================
echo   Compilando y firmando ultima version de ShadyFC...
echo ==============================================================
node scripts\release.cjs build
if %errorlevel% neq 0 (
    echo [ERROR] Fallo la compilacion.
    pause
    exit /b 1
)

set "OUT_DIR=%~dp0Entrega_Drive"
set "STAGE_FULL=%OUT_DIR%\ShadyFC-Chatbot"
set "STAGE_UPD=%OUT_DIR%\_stage_update"

if exist "%OUT_DIR%" rmdir /s /q "%OUT_DIR%"
mkdir "%STAGE_FULL%\dist-server"
mkdir "%STAGE_FULL%\dist-public"
mkdir "%STAGE_FULL%\public"
mkdir "%STAGE_FULL%\runtime"
mkdir "%STAGE_FULL%\models"

echo.
echo [1/2] Creando paquete base limpio (SIN node_modules para que Drive no lo parta)...
copy /y "%~dp0dist-server\server.cjs" "%STAGE_FULL%\dist-server\" >nul
xcopy /e /i /y /q "%~dp0dist-public" "%STAGE_FULL%\dist-public" >nul
xcopy /e /i /y /q "%~dp0public" "%STAGE_FULL%\public" >nul
xcopy /e /i /y /q "%~dp0runtime" "%STAGE_FULL%\runtime" >nul
copy /y "%~dp0version.json" "%STAGE_FULL%\" >nul
copy /y "%~dp0release-manifest.json" "%STAGE_FULL%\" >nul
copy /y "%~dp0release-manifest.sig" "%STAGE_FULL%\" >nul
copy /y "%~dp0Actualizar ShadyFC.bat" "%STAGE_FULL%\" >nul
copy /y "%~dp0Abrir ShadyFC.vbs" "%STAGE_FULL%\" >nul
copy /y "%~dp0Detener ShadyFC.bat" "%STAGE_FULL%\" >nul
copy /y "%~dp0LEEME - Guia para Daniel.txt" "%STAGE_FULL%\" >nul

powershell -NoProfile -Command "Compress-Archive -Path '%STAGE_FULL%' -DestinationPath '%OUT_DIR%\1-ShadyFC-Programa-Base.zip' -Force"
rmdir /s /q "%STAGE_FULL%"

echo [2/2] Creando paquete ligero de actualizacion (~1 MB para mandar hasta por WhatsApp)...
mkdir "%STAGE_UPD%\dist-server"
mkdir "%STAGE_UPD%\dist-public"
mkdir "%STAGE_UPD%\public"
copy /y "%~dp0dist-server\server.cjs" "%STAGE_UPD%\dist-server\" >nul
xcopy /e /i /y /q "%~dp0dist-public" "%STAGE_UPD%\dist-public" >nul
xcopy /e /i /y /q "%~dp0public" "%STAGE_UPD%\public" >nul
copy /y "%~dp0version.json" "%STAGE_UPD%\" >nul
copy /y "%~dp0release-manifest.json" "%STAGE_UPD%\" >nul
copy /y "%~dp0release-manifest.sig" "%STAGE_UPD%\" >nul
copy /y "%~dp0Actualizar ShadyFC.bat" "%STAGE_UPD%\" >nul
copy /y "%~dp0LEEME - Guia para Daniel.txt" "%STAGE_UPD%\" >nul
copy /y "%~dp0Abrir ShadyFC.vbs" "%STAGE_UPD%\" >nul
copy /y "%~dp0Detener ShadyFC.bat" "%STAGE_UPD%\" >nul

powershell -NoProfile -Command "Compress-Archive -Path '%STAGE_UPD%\*' -DestinationPath '%OUT_DIR%\2-Update-Rapido-ShadyFC.zip' -Force"
rmdir /s /q "%STAGE_UPD%"

echo.
echo ==============================================================
echo   LISTO! Archivos creados en la carpeta: Entrega_Drive
echo   1) 1-ShadyFC-Programa-Base.zip (Subir a Drive junto al .gguf)
echo   2) 2-Update-Rapido-ShadyFC.zip (~1 MB para futuros updates)
echo ==============================================================
pause
