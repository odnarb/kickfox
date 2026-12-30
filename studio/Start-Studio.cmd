@echo off
setlocal
title Kickfox Studio
set "host="
if exist "%~dp0..\builds\Kickfox-Studio\Kickfox-Studio.exe" set "host=--native"
where py.exe >nul 2>&1
if not errorlevel 1 (
    py -3 -I "%~dp0bridge.py" %host%
    goto end
)
where python.exe >nul 2>&1
if not errorlevel 1 (
    python -I "%~dp0bridge.py" %host%
    goto end
)
echo Python 3 was not found. You can open Kickfox-Studio.html directly for standalone editing.
pause
exit /b 1
:end
if errorlevel 1 (
    echo Could not start the desktop bridge. Check Python 3.9+ or open Kickfox-Studio.html directly.
    pause
)
