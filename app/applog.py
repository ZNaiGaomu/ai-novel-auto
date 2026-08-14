"""后台日志（二批R5）：静默失败留痕落盘，标准库 RotatingFileHandler，零新依赖。
日志文件：data/config/app.log（2MB 轮转，保留 2 份历史）。"""
import logging
from logging.handlers import RotatingFileHandler

from .storage import CONFIG_DIR, ensure_dirs

_logger: logging.Logger | None = None


def get_logger() -> logging.Logger:
    global _logger
    if _logger is None:
        ensure_dirs()
        logger = logging.getLogger("workstation")
        logger.setLevel(logging.INFO)
        if not logger.handlers:
            handler = RotatingFileHandler(
                CONFIG_DIR / "app.log", maxBytes=2 * 1024 * 1024,
                backupCount=2, encoding="utf-8")
            handler.setFormatter(logging.Formatter(
                "%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S"))
            logger.addHandler(handler)
        _logger = logger
    return _logger


def log_warn(msg: str) -> None:
    try:
        get_logger().warning(msg)
    except Exception:
        pass  # 日志本身绝不能拖垮业务


def log_error(msg: str) -> None:
    try:
        get_logger().error(msg)
    except Exception:
        pass
