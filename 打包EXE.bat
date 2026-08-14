@echo off
chcp 65001 >nul
title 打包为单 EXE
cd /d %~dp0
echo 本脚本把工作站打包为单个 EXE（仅打包时需要 pyinstaller，日常运行不依赖它）。
python -m pip show pyinstaller >nul 2>&1 || (
    echo 正在安装打包工具 pyinstaller...
    python -m pip install pyinstaller -q --disable-pip-version-check
)
python -m PyInstaller --onefile --name "AI小说工作站" ^
    --add-data "static;static" ^
    --hidden-import uvicorn.logging --hidden-import uvicorn.loops.auto ^
    --hidden-import uvicorn.protocols.http.auto --hidden-import uvicorn.protocols.websockets.auto ^
    --hidden-import uvicorn.lifespan.on ^
    run.py
echo.
echo 完成！EXE 位于 dist\AI小说工作站.exe —— 拷到任何 Windows 电脑双击即用，
echo 数据自动保存在 EXE 同目录的 data\ 文件夹（原有 data 可直接拷过去继续用）。
pause
