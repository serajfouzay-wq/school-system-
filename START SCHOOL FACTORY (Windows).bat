@echo off
rem School Factory - double-click to start.
rem Makes each school's copy of the School System, and activates their computers.
title School Factory
cd /d "%~dp0"

echo.
echo   School Factory
echo   ==============
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)"
if errorlevel 1 goto oldnode

echo   Starting. Your browser will open the factory.
echo   Keep this window open while you work. Close it when you are done.
echo.
node scripts\builder\server.mjs --open
echo.
pause
exit /b 0

:nonode
echo   Node.js is not installed on this computer.
echo.
echo   1. Your browser will open the Node.js download page.
echo   2. Download the "LTS" version for Windows and install it
echo      (click Next on every screen).
echo   3. Then double-click this file again.
echo.
start "" "https://nodejs.org/en/download"
pause
exit /b 1

:oldnode
echo   The Node.js on this computer is too old. Version 20 or newer is needed.
echo   Install the "LTS" version from https://nodejs.org and try again.
echo.
start "" "https://nodejs.org/en/download"
pause
exit /b 1
