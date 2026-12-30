@echo off
setlocal
title Kickfox Studio - Connect Codex
where py.exe >nul 2>&1
if not errorlevel 1 (
    py -3 -I "%~dp0setup_codex.py"
) else (
    python.exe -I "%~dp0setup_codex.py"
)
if errorlevel 1 (
    echo Setup stopped. You can still open Studio without Codex.
    pause
    exit /b 1
)
call "%~dp0Start-Studio.cmd"
exit /b %errorlevel%
