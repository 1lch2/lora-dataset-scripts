"""打开 Python 托管的前端，或在开发模式下管理 Vite 服务。"""
import os
import shutil
import socket
import subprocess
import time
import webbrowser
from pathlib import Path

import requests

APP = Path(__file__).resolve().parents[1] / 'app'
DIST = APP / 'dist'


def stop_frontend(process):
    if process is None or process.poll() is not None:
        return
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        process.terminate()
    process.wait(timeout=10)


def start_frontend(api_port, port=None, open_browser=True):
    api_url = f'http://127.0.0.1:{api_port}'
    if port is None:
        if not (DIST / 'index.html').is_file() or not (DIST / 'assets').is_dir():
            raise ValueError('缺少前端编译产物，请使用包含 app/dist 的完整程序包。'
                             '从源码运行可先执行 install-dev-deps.bat，再执行 npm run build --prefix app，'
                             '或直接用 start-dev-webui.bat 开发。')
        print(f'工作台：{api_url}', flush=True)
        if open_browser:
            webbrowser.open(api_url)
        return None

    url = f'http://127.0.0.1:{port}'
    session = requests.get(api_url + '/api/session', timeout=5)
    if session.status_code == 404:
        raise ValueError(f'端口 {api_port} 仍运行旧版审核服务，请关闭旧审核终端后重试，或使用 --port 指定其他端口；无需关闭 Forge')
    session.raise_for_status()
    token = session.json()['token']

    def ready():
        try:
            response = requests.get(url + '/api/session', timeout=2)
            return response.ok and response.json().get('token') == token and requests.get(url + '/@vite/client', timeout=2).ok
        except (requests.RequestException, ValueError):
            return False

    process = None
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=1):
            occupied = True
    except OSError:
        occupied = False
    if occupied:
        if not ready():
            raise ValueError(f'前端端口 {port} 被其他服务或数据集占用，请使用 --frontend-port 指定其他端口')
        print(f'复用前端开发服务：{url}', flush=True)
    else:
        npm = shutil.which('npm.cmd' if os.name == 'nt' else 'npm')
        if not npm:
            raise ValueError('未找到 npm，请安装 Node.js 22.12+，然后运行 install-dev-deps.bat')
        if not (APP / 'node_modules' / 'vite' / 'bin' / 'vite.js').is_file():
            raise ValueError('前端依赖尚未安装，请运行 install-dev-deps.bat')
        env = dict(os.environ, REVIEW_API_URL=api_url)
        command = [npm, 'run', 'dev', '--', '--port', str(port)]
        if os.name == 'nt':
            command = ['cmd.exe', '/d', '/c', *command]
        process = subprocess.Popen(command, cwd=APP, env=env)
        try:
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise ValueError(f'npm run dev 启动失败，退出码：{process.returncode}')
                if ready():
                    break
                time.sleep(0.25)
            else:
                raise ValueError('等待 Vite 开发服务超时，请检查终端日志')
        except BaseException:
            stop_frontend(process)
            raise
    print(f'审核页：{url}；API：{api_url}（Ctrl+C 停止，Forge 独立保留）', flush=True)
    if open_browser:
        webbrowser.open(url)
    return process
