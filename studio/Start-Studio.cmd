@echo off
setlocal
title Kickfox Studio
if exist "%~dp0.venv\Scripts\pythonw.exe" if not defined KICKFOX_CONSOLE (
    start "" "%~dp0.venv\Scripts\pythonw.exe" -I -B "%~dp0bridge.py" --windowed
    if not errorlevel 1 exit /b 0
)
if exist "%~dp0.venv\Scripts\python.exe" (
    "%~dp0.venv\Scripts\python.exe" -I -B "%~dp0bridge.py"
    goto end
)
where py.exe >nul 2>&1
if not errorlevel 1 (
    py -3 -I -B "%~dp0bridge.py"
    goto end
)
where python.exe >nul 2>&1
if not errorlevel 1 (
    python -I -B "%~dp0bridge.py"
    goto end
)
echo Python 3 was not found. Open Kickfox-Studio.exe to edit without the helper.
pause
exit /b 1
:end
if errorlevel 1 (
    echo Could not start the desktop bridge. Check the message above and the Windows build.
    pause
    exit /b 1
)
