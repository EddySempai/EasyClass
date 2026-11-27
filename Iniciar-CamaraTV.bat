@echo off
cd /d "%~dp0"
echo Iniciando Camara TV Aula...
if not exist "node_modules" (
  echo Instalando dependencias por primera vez...
  call npm install --no-audit --no-fund
)
start "" http://localhost:3000/tv
node src/server.js
pause
