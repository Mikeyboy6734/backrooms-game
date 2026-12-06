@echo off
title BACKROOMS: LOST SIGNAL server
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed!
  echo  Get it free from https://nodejs.org  ^(pick LTS^), then double-click start.bat again.
  echo.
  start "" "https://nodejs.org"
  pause
  exit /b
)
start "" "http://localhost:3000"
node server.js
pause
