@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "DEV_MODE="
set "DEVICE=auto"
if /i "%~1"=="--dev" (
    set "DEV_MODE=1"
    shift
)
if /i "%~1"=="--gpu" set "DEVICE=gpu"
if /i "%~1"=="--cpu" set "DEVICE=cpu"
if not "%~2"=="" goto usage
if not "%~1"=="" if "%DEVICE%"=="auto" goto usage
uv --version >nul 2>&1
if errorlevel 1 (
    echo uv is required. Install it in PowerShell with:
    echo     winget install --id=astral-sh.uv -e
    echo Or follow https://docs.astral.sh/uv/getting-started/installation/
    echo Reopen your terminal or this script after installation.
    echo uv will download Python 3.10; no system Python installation is needed.
    goto failed
)

if not defined DEV_MODE goto python

echo Checking Node.js and npm...
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22 || (a===22 && b>=12) ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo Node.js 22.12 or newer is required. Install it from https://nodejs.org/
    echo Include npm and add Node.js to PATH, then reopen this script.
    goto failed
)
call npm.cmd --version
if errorlevel 1 (
    echo npm is missing or cannot run. Reinstall Node.js with npm and PATH enabled.
    goto failed
)

:python
echo Preparing project Python 3.10 environment...
if exist ".venv-preprocess\Scripts\python.exe" goto check_venv
if exist ".venv-preprocess" (
    echo Existing .venv-preprocess is incomplete. Rename it before retrying.
    goto failed
)
uv venv --python 3.10 --managed-python .venv-preprocess
if errorlevel 1 goto failed

:check_venv
".venv-preprocess\Scripts\python.exe" -c "import sys; print('Python', sys.version.split()[0]); sys.exit(sys.version_info[:2] != (3, 10) or sys.prefix == sys.base_prefix)"
if errorlevel 1 (
    echo Existing .venv-preprocess is not a working Python 3.10 virtual environment.
    echo Rename the old environment and retry; uv will prepare Python 3.10.
    goto failed
)

echo Installing project Python dependencies...
set "PY=.venv-preprocess\Scripts\python.exe"
set "INDEX=https://pypi.tuna.tsinghua.edu.cn/simple"
if "%DEVICE%"=="cpu" goto cpu
if "%DEVICE%"=="gpu" goto gpu
nvidia-smi -L 2>nul | findstr /b "GPU " >nul
if errorlevel 1 goto cpu

:gpu
echo Installing ONNX Runtime GPU with CUDA and cuDNN. Use --cpu for the smaller CPU package.
set "OTHER=onnxruntime"
set "REQUIREMENTS=requirements-preprocess-gpu.txt"
goto runtime

:cpu
echo Installing ONNX Runtime CPU...
set "OTHER=onnxruntime-gpu"
set "REQUIREMENTS=requirements-preprocess.txt"

:runtime
rem Both packages share files. Never uninstall the current runtime while it is in use.
"%PY%" -c "import importlib.metadata as m, sys; sys.exit(0 if '%OTHER%' in m.packages_distributions().get('onnxruntime', []) else 1)"
if errorlevel 1 goto install
"%PY%" -c "from pathlib import Path; import sys; [p.open('r+b').close() for p in (Path(sys.prefix)/'Lib/site-packages/onnxruntime/capi').glob('*.pyd')]"
if errorlevel 1 (
    echo Close the running WebUI before changing ONNX Runtime.
    goto failed
)
uv pip uninstall --python "%PY%" onnxruntime onnxruntime-gpu
if errorlevel 1 goto failed

:install
uv pip install --python "%PY%" --default-index %INDEX% -r "%REQUIREMENTS%"
if not errorlevel 1 goto verify
if "%OTHER%"=="onnxruntime-gpu" goto failed
echo GPU installation failed. Restoring the CPU runtime...
goto cpu

:verify
"%PY%" -c "import onnxruntime as ort; print('ONNX Runtime', ort.__version__, ort.get_available_providers())"
if errorlevel 1 goto failed
if not defined DEV_MODE goto done

echo Installing frontend dependencies...
call npm.cmd ci --prefix app
if errorlevel 1 goto failed

:done
echo.
if defined DEV_MODE (
    echo Project dependencies installed. Run start-dev-webui.bat to open the WebUI.
) else if not exist "app\dist\index.html" (
    echo Python dependencies installed. The built frontend is missing from app\dist.
    echo Use the full package, or run install-dev-deps.bat and then start-dev-webui.bat.
) else (
    echo Project dependencies installed. Run start-webui.bat to open the WebUI.
)
echo Optional SAM 3 visual evidence: run install-sam3.bat separately.
echo Forge Neo, plugins and model weights are not installed by this script.
pause
exit /b 0

:usage
echo Usage: install-deps.bat [--dev] [--cpu or --gpu]
:failed
echo.
echo Installation stopped. Fix the error above, then rerun this script.
pause
exit /b 1
