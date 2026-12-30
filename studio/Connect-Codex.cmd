@echo off
setlocal
title Kickfox Studio - Connect Codex
if exist "%~dp0.venv\Scripts\python.exe" (
    "%~dp0.venv\Scripts\python.exe" -I -B "%~dp0setup_codex.py"
    goto checked
)
where py.exe >nul 2>&1
if not errorlevel 1 (
    py -3 -I -B "%~dp0setup_codex.py"
) else (
    python.exe -I -B "%~dp0setup_codex.py"
)
:checked
if errorlevel 1 (
    echo Setup stopped. You can still open Studio without Codex.
    pause
    exit /b 1
)
call "%~dp0Start-Studio.cmd"
exit /b %errorlevel%
