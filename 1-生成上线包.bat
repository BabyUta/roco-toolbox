@echo off
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if not defined NODE goto nonode

rem esbuild lives in the shared isolated workspace, not in this repo
set "NODE_PATH=%USERPROFILE%\.workbuddy\binaries\node\workspace\node_modules"

chcp 65001 >nul
title Roco - build web-dist (comments stripped)

echo [1/3] strip comments:  web\  to  web-dist\
"%NODE%" strip-comments.js
if errorlevel 1 goto failed

echo.
echo [2/3] manifest for the deploy copy:  web-dist\version.json
"%NODE%" gen-hot-manifest.js web-dist
if errorlevel 1 goto failed

echo.
echo [3/3] manifest for the source (keeps hotupdate-check happy):  web\version.json
"%NODE%" gen-hot-manifest.js
if errorlevel 1 goto failed

echo.
echo ======================================================================
echo   Upload EVERYTHING INSIDE  web-dist\  to  https://roco.lua.hk/
echo   Do NOT upload  web\  - it still contains the comments.
echo   After uploading, run the check-online bat with:  --dir web-dist
echo ======================================================================
echo.
if not "%~1"=="nopause" pause
exit /b

:failed
echo.
echo   [ERROR] build failed - nothing was uploaded. See the output above.
echo.
if not "%~1"=="nopause" pause
exit /b 1

:nonode
echo.
echo   [ERROR] Node.js not found.
echo   Please install Node.js LTS from https://nodejs.org/ and run this file again.
echo.
if not "%~1"=="nopause" pause
exit /b
