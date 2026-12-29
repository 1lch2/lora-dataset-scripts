@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "WEBUI_PYTHON=.venv-preprocess\Scripts\python.exe"
if not exist "%WEBUI_PYTHON%" goto setup
"%WEBUI_PYTHON%" -c "import sys; sys.exit(sys.version_info[:2] != (3, 10) or sys.prefix == sys.base_prefix)"
if errorlevel 1 goto setup
"%WEBUI_PYTHON%" -m webui %*
set "LAUNCH_EXIT=%ERRORLEVEL%"
if not "%LAUNCH_EXIT%"=="0" pause
exit /b %LAUNCH_EXIT%

:setup
echo The WebUI needs a Python 3.10 virtual environment in .venv-preprocess.
if exist ".venv-preprocess" echo Rename the incomplete or incompatible environment before reinstalling.
uv --version >nul 2>&1
if errorlevel 1 (
    echo Install uv in PowerShell: winget install --id=astral-sh.uv -e
    echo Or follow https://docs.astral.sh/uv/getting-started/installation/
    echo Then reopen your terminal. uv will download Python 3.10.
)
if /i "%~1"=="--dev" (
    echo Run install-dev-deps.bat first.
) else if not exist "app\dist\index.html" (
    echo Missing app\dist. Use the full package, or run install-dev-deps.bat and then start-dev-webui.bat.
) else (
    echo Run install-deps.bat first.
)
pause
exit /b 1
