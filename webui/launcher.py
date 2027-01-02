"""Windows launcher: reuse Forge or start it in a dedicated visible console."""
import argparse
import os
import re
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

import requests

from .settings import SETTINGS_PATH, load_settings, validate_forge
from .server import serve
from .frontend import start_frontend, stop_frontend

ROOT = Path(__file__).resolve().parent.parent


def listening(host, port):
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def forge_ready(url):
    try:
        response = requests.get(url.rstrip('/') + '/sdapi/v1/upscalers', timeout=3)
        return response.ok and isinstance(response.json(), list)
    except (requests.RequestException, ValueError):
        return False


def forge_arguments(directory):
    # Preserve this installation's literal startup options without executing or
    # rewriting webui-user.bat (which does not forward --api to webui.bat).
    user_bat = directory / 'webui-user.bat'
    if not user_bat.is_file():
        return os.environ.get('COMMANDLINE_ARGS', '')
    content = user_bat.read_bytes().decode('utf-8', errors='replace')
    value = os.environ.get('COMMANDLINE_ARGS', '')
    for assignment in re.findall(r'^\s*@?set\s+(.+?)\s*$', content, re.I | re.M):
        if assignment.startswith('"') and assignment.endswith('"'):
            assignment = assignment[1:-1]
        name, separator, setting = assignment.partition('=')
        if separator and name.upper() == 'COMMANDLINE_ARGS':
            value = setting.strip()
    if any(c in value for c in '%!&|<>^\r\n'):
        raise ValueError('webui-user.bat 使用动态启动参数，请先手动启动带 --api 的 Forge 再运行本入口')
    return value


def forge_console(directory, port):
    directory = directory.resolve()
    if not (directory / 'webui.bat').is_file():
        raise ValueError(f'未找到 Forge 启动脚本：{directory / "webui.bat"}')
    env = os.environ.copy()
    env['COMMANDLINE_ARGS'] = forge_arguments(directory) + f' --api --port {port}'
    if os.name == 'nt':
        import ctypes
        ctypes.windll.kernel32.SetConsoleTitleW('Forge - API / model logs')
    print(f'Forge 独立终端：{directory}\n关闭本窗口可停止此 Forge 实例。', flush=True)
    try:
        return subprocess.call(['cmd.exe', '/d', '/c', 'webui.bat'], cwd=directory, env=env)
    except KeyboardInterrupt:
        return 130
    finally:
        try:
            input('\nForge 已退出。按 Enter 关闭终端…')
        except (EOFError, KeyboardInterrupt):
            pass


def ensure_forge(url, directory, timeout, stop=None):
    stop = stop or threading.Event()
    if stop.is_set():
        return
    if forge_ready(url):
        print(f'复用 Forge API：{url}', flush=True)
        return
    if stop.is_set():
        return
    address = urlparse(url)
    if address.hostname not in ('127.0.0.1', 'localhost', '::1') or address.scheme != 'http':
        raise ValueError(f'Forge API 未就绪：{url}。远程或 HTTPS 地址需先自行启动服务')
    port = address.port or 80
    if not listening(address.hostname, port):
        directory = directory.resolve()
        if not (directory / 'webui.bat').is_file():
            raise ValueError(f'未找到 {directory / "webui.bat"}，请使用 --forge-dir 指定 Forge 目录')
        forge_arguments(directory)  # Validate before opening a console.
        if os.name != 'nt':
            raise ValueError('自动启动 Forge 的 BAT 脚本仅支持 Windows')
        if stop.is_set():
            return
        subprocess.Popen([sys.executable, '-m', 'webui', '--forge-console',
                          '--forge-dir', str(directory), '--port', str(port)],
                         cwd=ROOT, creationflags=subprocess.CREATE_NEW_CONSOLE)
        print('已打开 Forge 独立终端，正在等待 API 就绪…', flush=True)
    else:
        print('Forge 端口已被占用，等待已有服务 API 就绪，不启动第二个实例…', flush=True)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if stop.is_set():
            return
        if forge_ready(url):
            print('Forge API 已就绪。', flush=True)
            return
        if stop.wait(2):
            return
    raise ValueError(f'等待 Forge API 超时：{url}。请检查 Forge 终端日志及 --api 参数；确认端口没有被其他服务占用')


def launch(forge_dir, port, timeout, open_browser=True, frontend_port=None, settings_path=SETTINGS_PATH):
    config = load_settings(path=settings_path)
    if forge_dir is not None:
        config['forge_dir'] = str(forge_dir.resolve())
    review_url = f'http://127.0.0.1:{port}'
    # Inspect the existing review process before starting any new services.
    existing = False
    if listening('127.0.0.1', port):
        try:
            response = requests.get(review_url + '/api/session', timeout=5)
            response.raise_for_status()
            data = response.json()
            existing = (data.get('manualWorkflow') is True and data.get('settingsEnabled') is True
                        and data.get('settingsPath') == str(Path(settings_path).resolve()))
        except (requests.RequestException, ValueError, KeyError, TypeError):
            pass
        if not existing:
            raise ValueError(f'审核端口 {port} 被其他服务或数据集占用，请使用 --port 指定其他端口')
    if existing:
        print(f'复用审核页：{review_url}', flush=True)
        frontend = start_frontend(port, frontend_port, open_browser)
        if frontend is not None:
            try:
                frontend.wait()
            finally:
                stop_frontend(frontend)
        return
    print('正在启动 UI；请在网页中选择数据集，导入后手动执行所需处理。', flush=True)
    crop_stop = threading.Event()

    def setup(selected):
        directory = Path(validate_forge(selected.get('forge_dir', '')))
        ensure_forge(selected['forge_url'], directory, timeout, crop_stop)

    serve(None, port, open_browser, frontend_port, config=config,
          model_setup=setup, settings_path=settings_path, crop_stop=crop_stop)


def main():
    parser = argparse.ArgumentParser(description='启动 LoRA 数据工作台，默认使用 app/dist 中的前端')
    parser.add_argument('--forge-dir', type=Path, help='可选：覆盖本次启动的 Forge 目录')
    parser.add_argument('--port', type=int, default=8765, help='Python 服务端口，默认 8765')
    parser.add_argument('--dev', action='store_true', help='使用 Vite 开发服务和热更新')
    parser.add_argument('--frontend-port', type=int, help='开发模式的 Vite 端口，默认 5173')
    parser.add_argument('--timeout', type=int, default=600, help='等待 Forge API 的秒数')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--forge-console', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    try:
        if args.frontend_port is not None and not args.dev:
            raise ValueError('--frontend-port 仅用于开发模式，请运行 start-dev-webui.bat 或使用 --dev')
        if args.dev and args.frontend_port is None:
            args.frontend_port = 5173
        if (not 1 <= args.port <= 65535 or args.timeout <= 0
                or args.frontend_port is not None and not 1 <= args.frontend_port <= 65535):
            raise ValueError('端口须为 1–65535，等待时间须大于零')
        if args.forge_console:
            return forge_console(args.forge_dir, args.port)
        launch(args.forge_dir, args.port, args.timeout, not args.no_browser, args.frontend_port)
        return 0
    except (OSError, ValueError) as error:
        print(f'启动失败：{error}', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
