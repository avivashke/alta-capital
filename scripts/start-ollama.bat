@echo off
REM Stops any existing CPU-only Ollama listener on port 11434
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :11434 ^| find "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)

REM Enable Intel Arc A370M GPU Vulkan offload 24/7
set OLLAMA_VULKAN=1
set OLLAMA_INTEL_GPU=1
set OLLAMA_FLASH_ATTENTION=0
set OLLAMA_KEEP_ALIVE=30m
set OLLAMA_MAX_LOADED_MODELS=1
set OLLAMA_NUM_PARALLEL=1
set OLLAMA_HOST=0.0.0.0:11434
set OLLAMA_ORIGINS=*

REM Run Ollama in foreground so Windows Task Scheduler (AltaOllamaServe) tracks & restarts it 24/7
if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
  "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve
) else (
  ollama serve
)
