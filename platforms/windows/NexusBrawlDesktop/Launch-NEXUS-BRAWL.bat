@echo off
setlocal
cd /d "%~dp0"
title NEXUS BRAWL - Windows Desktop Assistant

where node >nul 2>nul
if errorlevel 1 (
  echo [NEXUS BRAWL] Node.js was not found on this PC.
  echo Please install Node.js LTS from https://nodejs.org and try again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [NEXUS BRAWL] npm was not found on this PC.
  echo Please reinstall Node.js LTS from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo [NEXUS BRAWL] First-time setup: installing Electron and Stockfish 17.1 WASM...
  call npm install
  if errorlevel 1 (
    echo [NEXUS BRAWL] Dependency installation failed.
    pause
    exit /b 1
  )
)

echo [NEXUS BRAWL] Launching floating desktop assistant...
call npm start
if errorlevel 1 (
  echo [NEXUS BRAWL] Application exited with an error.
  pause
)
