@echo off
REM ============================================================
REM  Re洛克工具箱 - one-click launcher
REM  Starts cap-bridge (packet capture API) + a static server for web/
REM  NOTE: capturing packets needs Administrator rights.
REM        Right-click this file -> "Run as administrator".
REM  Keep this file pure ASCII: cmd.exe reads .bat as cp936,
REM  UTF-8 Chinese comments would garble the following commands.
REM ============================================================
setlocal
cd /d "%~dp0"

REM ---------- locate Python ----------
set "PY="
where python >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\python\versions\*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
if not defined PY for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"
if not defined PY for /d %%D in ("C:\Python*") do if exist "%%D\python.exe" set "PY=%%D\python.exe"

if not defined PY (
    echo [ERROR] Python not found.
    echo         Install Python 3.8+ from https://www.python.org and retry.
    echo.
    pause
    exit /b 1
)

REM ---------- admin check (informational only) ----------
net session >nul 2>&1
if errorlevel 1 (
    echo [WARN] Not running as Administrator.
    echo        Packet capture will most likely fail - please re-run as Administrator.
    echo.
)

echo [1/3] Starting cap-bridge ^(API on 127.0.0.1:8765^) ...
start "" "%PY%" "cap-bridge\cap-bridge.py"

echo [2/3] Starting static server for web\ on 127.0.0.1:8080 ...
start "" "%PY%" -m http.server 8080 --directory web

echo [3/3] Opening browser ...
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8080/index.html

echo.
echo ============================================================
echo   Web UI        : http://127.0.0.1:8080/index.html
echo   Capture API   : http://127.0.0.1:8765
echo.
echo   Closing this window does NOT stop the services.
echo   To stop them, close the two "python" processes.
echo ============================================================
echo.
pause
