@echo off
setlocal
chcp 65001 >nul
title SZU WebGIS Frontend Preview (5500)
cd /d "%~dp0"

set "PY_CMD="
where python >nul 2>nul && set "PY_CMD=python"
if not defined PY_CMD if exist "%~dp0..\ldz-backend\.venv\Scripts\python.exe" set "PY_CMD=%~dp0..\ldz-backend\.venv\Scripts\python.exe"

if not defined PY_CMD (
    echo [错误] 未找到 Python 环境，请先安装 Python 或检查 ldz-backend\.venv。
    pause
    exit /b 1
)

netstat -ano | findstr ":5500 " | findstr "LISTENING" >nul 2>nul
if %ERRORLEVEL%==0 (
    echo [提示] 5500 端口服务已在运行，正在打开浏览器...
    start "" "http://127.0.0.1:5500/index.html"
    exit /b 0
)

echo [启动] 正在 127.0.0.1:5500 启动深大 WebGIS 前端预览服务...
echo [提示] 关闭本窗口即可停止前端预览服务。
echo [地址] 巡检地图: http://127.0.0.1:5500/index.html
echo [地址] 空间分析: http://127.0.0.1:5500/analysis.html
echo.
start "" "http://127.0.0.1:5500/index.html"
"%PY_CMD%" -m http.server 5500 --bind 127.0.0.1
