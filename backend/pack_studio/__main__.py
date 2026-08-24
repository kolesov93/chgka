"""Command-line entry point for the local Pack Studio."""

from __future__ import annotations

import argparse
from pathlib import Path
import socket
import sys
import threading
import webbrowser

import uvicorn

from questions import QuestionParseError

from .imaging import ImageProcessingError
from .project import PackStudioError, PackStudioProject
from .server import create_app


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pack-studio",
        description=(
            "Локальная графическая оптимизация изображений CHGKA-пака."
        ),
    )
    parser.add_argument(
        "--source",
        required=True,
        type=Path,
        help="исходный pack (read-only)",
    )
    parser.add_argument(
        "--output",
        required=True,
        type=Path,
        help="отдельный результирующий pack",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=0,
        help="локальный порт; 0 = выбрать свободный",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="не открывать системный браузер автоматически",
    )
    return parser


def _listening_socket(port: int) -> socket.socket:
    if not 0 <= port <= 65535:
        raise PackStudioError("Port должен быть в диапазоне 0..65535")
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind(("127.0.0.1", port))
        sock.listen(2048)
    except OSError:
        sock.close()
        raise
    return sock


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    project: PackStudioProject | None = None
    sock: socket.socket | None = None
    try:
        print("Проверяю pack и готовлю варианты изображений…", flush=True)
        project = PackStudioProject(args.source, args.output)
        sock = _listening_socket(args.port)
        port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}/?token={project.session_token}"
        print(f"Pack Studio: {url}", flush=True)
        print(f"Source (только чтение): {project.source}", flush=True)
        print(f"Output: {project.output}", flush=True)
        print("Остановить: Ctrl+C", flush=True)
        if not args.no_browser:
            threading.Timer(0.4, webbrowser.open, args=(url,)).start()
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(project),
                host="127.0.0.1",
                port=port,
                log_level="warning",
            )
        )
        server.run(sockets=[sock])
        return 0
    except (PackStudioError, QuestionParseError, ImageProcessingError, OSError) as error:
        print(f"Pack Studio не запущен: {error}", file=sys.stderr)
        return 1
    finally:
        if sock is not None:
            sock.close()
        if project is not None:
            project.close()


if __name__ == "__main__":
    raise SystemExit(main())
