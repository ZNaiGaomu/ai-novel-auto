"""AI 小说工作站 - 应用入口。100% 本地运行，数据全部保存在 data/ 目录。"""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .storage import ensure_dirs
from .services import batch_queue
from .routers import (books_api, chapters_api, config_api, generate_api,
                      maintenance_api, materials_api, notebooklm_api,
                      chat_api, corpus_api, inbox_api, plans_api, quality_api, queue_api, rag_api, relations_api, stats_api, templates_api)

import sys

# 迭代三：打包兼容 —— 单 EXE 内静态资源位于 PyInstaller 解包目录
if getattr(sys, "frozen", False):
    STATIC_DIR = Path(getattr(sys, "_MEIPASS", ".")) / "static"
else:
    STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_dirs()
    batch_queue.start_worker()
    yield


app = FastAPI(title="AI小说工作站", version="1.0.0", lifespan=lifespan)

# R5：响应 gzip 压缩（starlette 内置零新依赖）——章节列表/大纲/统计等
# 大 JSON 传输量减少 60-80%，远程/手机访问时明显提速
from fastapi.middleware.gzip import GZipMiddleware
app.add_middleware(GZipMiddleware, minimum_size=1024)

for r in (config_api, books_api, materials_api, chapters_api, generate_api,
          rag_api, notebooklm_api, templates_api, queue_api, stats_api,
          maintenance_api, plans_api, chat_api, quality_api, relations_api, inbox_api, corpus_api):
    app.include_router(r.router)


@app.get("/")
def index():
    return FileResponse(str(STATIC_DIR / "index.html"))


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
