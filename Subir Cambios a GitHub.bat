@echo off
title Publicar Nueva Version de ShadyFC en GitHub
cd /d "%~dp0"

echo ==============================================================
echo   1. Subiendo version, compilando y firmando ShadyFC...
echo      La primera vez instala dependencias y crea tu llave de firma.
echo ==============================================================
node scripts\release.cjs bump
if %errorlevel% neq 0 goto FAIL
node scripts\release.cjs build
if %errorlevel% neq 0 goto FAIL

echo.
echo ==============================================================
echo   2. Subiendo cambios a GitHub (sin modelo ni datos locales)...
echo ==============================================================
git add -A
for /f "delims=" %%v in ('node -p "require('./version.json').version"') do set "NEW_VER=%%v"
git commit -m "Release ShadyFC v%NEW_VER%"
git push -u origin main
if %errorlevel% neq 0 goto FAIL

echo.
echo ==============================================================
echo   LISTO! Daniel ya puede darle 1 clic al boton "Actualizar"
echo ==============================================================
pause
exit /b 0

:FAIL
echo.
echo [ERROR] No se completo la publicacion. Revisa los mensajes de arriba.
pause
exit /b 1
