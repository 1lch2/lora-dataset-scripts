@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "SAM_PYTHON=.local\sam3-runtime\Scripts\python.exe"
set "GBC=.local\KohakuGBC"
set "REV=3202d9b95c21760c338ef5278faa1eb8ecb93ae1"
uv --version || goto failed
git --version || goto failed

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
if exist "%SAM_PYTHON%" goto dependencies
uv venv --python 3.12 .local\sam3-runtime || goto failed

:dependencies
uv pip install --python "%SAM_PYTHON%" --index https://download.pytorch.org/whl/cu130 -r requirements-sam3.txt || goto failed
for %%F in (model.safetensors config.json processor_config.json tokenizer.json merges.txt vocab.json tokenizer_config.json special_tokens_map.json) do if not exist ".local\sam3\%%F" goto download
goto verify

:download
echo Downloading facebook/sam3 from ModelScope...
uv run --no-project --with modelscope --python 3.12 python -c "from modelscope import snapshot_download; snapshot_download('facebook/sam3',allow_patterns=['*.safetensors','*.json','*.txt'], local_dir='.local/sam3')" || goto failed

:verify
"%SAM_PYTHON%" -c "import sys; sys.path.insert(0,'.local/KohakuGBC/src'); from kohakugbc_models.detect.sam3.model import Sam3Detector; import torch; sys.exit(0 if torch.cuda.is_available() and torch.cuda.is_bf16_supported(including_emulation=False) else 'A CUDA 13 compatible driver and BF16 GPU are required.')" || goto failed
echo SAM 3 installed. Enable SAM 3 in tag audit settings.
pause
exit /b 0

:failed
echo SAM 3 installation failed. Check the error above and retry.
pause
exit /b 1
