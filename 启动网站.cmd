@echo off
setlocal
chcp 65001 >nul
title SZU WebGIS
set "PYTHONIOENCODING=utf-8"
set "CAMPUS_PYTHON=%~dp0ldz-backend\.venv\Scripts\python.exe"
if not exist "%CAMPUS_PYTHON%" (
    echo [ERROR] Project Python environment not found:
    echo         %CAMPUS_PYTHON%
    echo See docs\本机启动与验收说明.md to create ldz-backend\.venv and install requirements.
    if not "%~1"=="--check" pause
    exit /b 1
)
"%CAMPUS_PYTHON%" "%~dp0ldz-backend\local_dev.py"
set "CAMPUS_RESULT=%ERRORLEVEL%"
if not "%~1"=="--check" pause
exit /b %CAMPUS_RESULT%
