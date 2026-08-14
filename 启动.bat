@echo off
chcp 65001 >nul
title AI小说工作站 v1.0
cd /d %~dp0
echo ================================
echo   AI 小说工作站 v1.0 正在启动...
echo ================================
python -m pip install -r requirements.txt -q --disable-pip-version-check
if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络或 Python 环境
    pause
    exit /b 1
)
start "" http://127.0.0.1:8655
python -m uvicorn app.main:app --host 127.0.0.1 --port 8655
pause
