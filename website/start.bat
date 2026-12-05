@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles(x86)%\nodejs;%LOCALAPPDATA%\Programs;%APPDATA%\npm"

chcp 65001 >nul 2>&1

where npm >nul 2>&1
if errorlevel 1 (
  echo Node.js and npm are required.
  pause
  exit /b 1
)
if not exist "node_modules\.bin\vite.cmd" (
  call npm ci
  if errorlevel 1 exit /b 1
)
call npm run dev -- --port 3000 --open
