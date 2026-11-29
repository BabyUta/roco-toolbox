@echo off
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul
if not errorlevel 1 set "NODE=node"
if not defined NODE for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%D\node.exe" set "NODE=%%D\node.exe"
if not defined NODE goto nonode

chcp 65001 >nul
title Roco - verify site

rem ---------------------------------------------------------------------------
rem  What goes online is web-dist\ (the build copy, comments stripped),
rem  NOT web\ (the commented source). So we compare against web-dist\ by default.
rem  Comparing against web\ would flag EVERY file, merely because the source
rem  still has its comments - a false alarm, not a real problem.
rem
rem  Override with your own --dir if you really mean another folder:
rem      this bat  --dir web
rem  Other flags are passed through:  --quick   --pull   nopause
rem ---------------------------------------------------------------------------

if not exist "web-dist\version.json" goto nobody

set "EXTRA=%*"
if "%EXTRA%"=="" set "EXTRA=--dir web-dist"
rem if the user already passed --dir, respect it; otherwise append our default
echo %EXTRA% | findstr /C:"--dir" >nul
if errorlevel 1 set "EXTRA=%EXTRA% --dir web-dist"

echo ======================================================================
echo   Verify online :  https://roco.lua.hk/
echo     [1] site files  vs  site manifest    (must match, or App never updates)
echo     [2] site files  vs  local web-dist\  (did the upload really land)
echo ======================================================================
echo.
"%NODE%" verify-hot-site.js %EXTRA%
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (echo   RESULT: PASS - the site matches its manifest.) else (echo   RESULT: FAIL - read the report above.)
echo.
if not "%~1"=="nopause" pause
exit /b %RC%

:nobody
echo.
echo   [ERROR] web-dist\version.json not found.
echo   Run the "1-" bat in this folder first: it builds web-dist\ out of web\.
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
