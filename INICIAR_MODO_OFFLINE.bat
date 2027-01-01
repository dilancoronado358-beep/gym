@echo off
title ENSING Fit - Hub Local Modo Sin Internet
cd /d "%~dp0"

echo.
echo ============================================================
echo   ENSING Fit - Iniciando Servidor Local (Modo Sin Internet)
echo ============================================================
echo.

if not exist "dist\index.html" (
  echo [1/2] Compilando aplicacion para modo offline por primera vez...
  call npm.cmd run build
  if errorlevel 1 (
    echo Error al compilar la aplicacion.
    pause
    exit /b 1
  )
)

echo [2/2] Encendiendo Hub Local en puerto 4545...
echo       No cierres esta ventana mientras uses el modo offline.
echo.
node biometric-bridge/server.mjs
pause
