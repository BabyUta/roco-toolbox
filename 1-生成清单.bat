@echo off
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if not defined NODE goto nonode

chcp 65001 >nul
title Roco - generate hot manifest
"%NODE%" gen-hot-manifest.js
echo.
if not "%~1"=="nopause" pause
exit /b

:nonode
echo.
echo   [ERROR] Node.js not found.
echo   Please install Node.js LTS from https://nodejs.org/ and run this file again.
echo.
if not "%~1"=="nopause" pause
exit /b
