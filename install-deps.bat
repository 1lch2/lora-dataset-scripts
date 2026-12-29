@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
uv --version >nul 2>&1
if errorlevel 1 (
    echo uv is required. Install it in PowerShell with:
    echo     winget install --id=astral-sh.uv -e
    echo Or follow https://docs.astral.sh/uv/getting-started/installation/
    echo Reopen your terminal or this script after installation.
    echo uv will download Python 3.10; no system Python installation is needed.
    goto failed
)

if /i not "%~1"=="--dev" goto python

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
uv pip install --python ".venv-preprocess\Scripts\python.exe" --default-index https://pypi.tuna.tsinghua.edu.cn/simple -r requirements-preprocess.txt
if errorlevel 1 goto failed
if /i not "%~1"=="--dev" goto done

echo Installing frontend dependencies...
call npm.cmd ci --prefix app
if errorlevel 1 goto failed

:done
echo.
if /i "%~1"=="--dev" (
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

:failed
echo.
echo Installation stopped. Fix the error above, then rerun this script.
pause
exit /b 1
