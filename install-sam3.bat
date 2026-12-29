@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "SAM_PYTHON=.local\sam3-runtime\Scripts\python.exe"
set "SAM_FILES=model.safetensors config.json processor_config.json tokenizer.json merges.txt vocab.json tokenizer_config.json special_tokens_map.json"
set "GBC=.local\KohakuGBC"
set "REV=3202d9b95c21760c338ef5278faa1eb8ecb93ae1"
echo Optional SAM 3 requires a CUDA 13 compatible driver and an NVIDIA GPU with native BF16.
uv --version >nul 2>&1
if errorlevel 1 (
    echo uv is required. Install it in PowerShell with:
    echo     winget install --id=astral-sh.uv -e
    echo Or follow https://docs.astral.sh/uv/getting-started/installation/
    echo Reopen your terminal or this script after installation.
    echo uv will download Python 3.12; no system Python installation is needed.
    goto failed
)
git --version >nul 2>&1
if errorlevel 1 (
    echo Git is required. Install Git for Windows from https://git-scm.com/download/win
    echo Add Git to PATH, then reopen your terminal or this script.
    goto failed
)

echo Preparing a separate Python 3.12 environment for SAM 3...
if exist "%SAM_PYTHON%" goto check_venv
if exist ".local\sam3-runtime" (
    echo Existing .local\sam3-runtime is incomplete. Rename it before retrying.
    goto failed
)
uv venv --python 3.12 --managed-python .local\sam3-runtime || goto failed

:check_venv
"%SAM_PYTHON%" -E -X utf8 -c "import sys; print('Python', sys.version.split()[0]); sys.exit(sys.version_info[:2] != (3, 12) or sys.prefix == sys.base_prefix)"
if errorlevel 1 (
    echo Existing .local\sam3-runtime is not a working Python 3.12 virtual environment.
    echo Rename the old environment and retry; uv will prepare Python 3.12.
    goto failed
)

echo Preparing SAM 3 detector sources...
if not exist "%GBC%\.git\HEAD" git init "%GBC%" || goto failed
cd /d "%GBC%" || goto failed
git rev-parse --verify --quiet HEAD >nul
if not errorlevel 1 goto check_revision
git sparse-checkout set src/kohakugbc_models/detect src/kohakugbc_models/kernels || goto failed
git fetch --depth=1 https://github.com/KohakuBlueleaf/KohakuGBC.git %REV% || goto failed
git checkout --detach FETCH_HEAD || goto failed

:check_revision
set "HEAD_REV="
for /f %%G in ('git rev-parse HEAD') do set "HEAD_REV=%%G"
cd /d "%~dp0"
if not "%HEAD_REV%"=="%REV%" (
    echo Unexpected or incomplete KohakuGBC checkout. Rename %GBC% and retry.
    goto failed
)
echo Installing SAM 3 dependencies and checking GPU support...
uv pip install --python "%SAM_PYTHON%" --index https://download.pytorch.org/whl/cu130 -r requirements-sam3.txt || goto failed
"%SAM_PYTHON%" -E -X utf8 -c "import sys; sys.path.insert(0,'.local/KohakuGBC/src'); from kohakugbc_models.detect.sam3.model import Sam3Detector; import torch; sys.exit(0 if torch.cuda.is_available() and torch.cuda.is_bf16_supported(including_emulation=False) else 'A CUDA 13 compatible driver and BF16 GPU are required.')" || goto failed
if exist ".venv-preprocess\Scripts\python.exe" (
    echo Checking SAM 3 worker startup from the WebUI environment...
    ".venv-preprocess\Scripts\python.exe" -E -X utf8 -c "import subprocess; from dataset_pipeline.sam_worker import worker_command; subprocess.run(worker_command(), stdin=subprocess.DEVNULL, check=True)" || goto failed
)

set "NEED_DOWNLOAD="
for %%F in (%SAM_FILES%) do if not exist ".local\sam3\%%F" set "NEED_DOWNLOAD=1"
if defined NEED_DOWNLOAD (
    echo Downloading facebook/sam3 from ModelScope, about 3.44 GB...
    set "PYTHONHOME="
    uv run --no-project --with modelscope --python "%SAM_PYTHON%" python -c "from modelscope import snapshot_download; snapshot_download('facebook/sam3',allow_patterns=['*.safetensors','*.json','*.txt'], local_dir='.local/sam3')" || goto failed
    for %%F in (%SAM_FILES%) do if not exist ".local\sam3\%%F" (
        echo Missing .local\sam3\%%F after download. Check ModelScope access or see PREPROCESS.md for manual setup.
        goto failed
    )
)

echo SAM 3 installed. Enable SAM 3 in tag audit settings.
pause
exit /b 0

:failed
echo SAM 3 installation failed. Check the error above and retry.
pause
exit /b 1
