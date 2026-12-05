@echo off
title Publicar Nueva Version de ShadyFC en GitHub
cd /d "%~dp0"

echo ==============================================================
echo   1. Incrementando version y compilando ShadyFC...
echo ==============================================================
node -e "const fs=require('fs'); const p='version.json'; const v=JSON.parse(fs.readFileSync(p,'utf8')); const parts=v.version.split('.').map(Number); parts[2]=(parts[2]||0)+1; v.version=parts.join('.'); v.updatedAt=new Date().toISOString().slice(0,10); fs.writeFileSync(p, JSON.stringify(v,null,2)+'\n'); console.log('Nueva version:', v.version);"

node scripts\sync-repo-config.cjs
call npm run build
if %errorlevel% neq 0 (
    echo [ERROR] Fallo la compilacion.
    pause
    exit /b 1
)

echo.
echo ==============================================================
echo   2. Subiendo cambios a GitHub (sin modelo ni datos locales)...
echo ==============================================================
git add -A
for /f "delims=" %%v in ('node -p "require('./version.json').version"') do set "NEW_VER=%%v"
git commit -m "Release ShadyFC v%NEW_VER%"
git push -u origin main

echo.
echo ==============================================================
echo   LISTO! Daniel ya puede darle 1 clic al boton "Actualizar"
echo ==============================================================
pause
