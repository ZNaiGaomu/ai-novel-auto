"""统一启动器：开发环境与 PyInstaller 单 EXE 通用（迭代三）。
- 直接运行：python run.py
- 打包后：双击 AI小说工作站.exe，数据保存在 exe 同目录 data/ 下
"""
import threading
import webbrowser

import uvicorn

from app.main import app

PORT = 8655


def _open_browser():
    webbrowser.open(f"http://127.0.0.1:{PORT}")


if __name__ == "__main__":
    threading.Timer(1.5, _open_browser).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
