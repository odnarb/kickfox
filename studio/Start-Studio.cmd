@echo off
setlocal
title Kickfox Studio
where py.exe >nul 2>&1
if not errorlevel 1 (
    py -3 -I "%~dp0bridge.py"
    goto end
)
where python.exe >nul 2>&1
if not errorlevel 1 (
    python -I "%~dp0bridge.py"
    goto end
)
echo Python 3 was not found. Open builds\Kickfox-Studio\Kickfox-Studio.exe to edit without the helper.
pause
exit /b 1
:end
if errorlevel 1 (
    echo Could not start the desktop bridge. Check the message above and the Windows build.
    pause
    exit /b 1
)
