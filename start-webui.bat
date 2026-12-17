@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist ".venv-preprocess\Scripts\python.exe" (
    if /i "%~1"=="--dev" (
        echo Missing .venv-preprocess. Run install-dev-deps.bat first.
    ) else (
        echo Missing .venv-preprocess. Run install-deps.bat first.
    )
    pause
    exit /b 1
)
".venv-preprocess\Scripts\python.exe" -m webui %*
set "LAUNCH_EXIT=%ERRORLEVEL%"
if not "%LAUNCH_EXIT%"=="0" pause
exit /b %LAUNCH_EXIT%
