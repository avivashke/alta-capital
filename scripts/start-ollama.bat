@echo off
REM Stops any existing Ollama tray app or CPU-only listener on port 11434
taskkill /F /IM "ollama app.exe" >nul 2>&1
taskkill /F /IM "ollama.exe" >nul 2>&1
taskkill /F /IM "llama-server.exe" >nul 2>&1
timeout /t 2 /nobreak >nul

REM Enable Intel Arc A370M GPU Vulkan offload 24/7 (stable 100% GPU config for 4 GB VRAM)
set OLLAMA_VULKAN=1
set OLLAMA_INTEL_GPU=1
set OLLAMA_FLASH_ATTENTION=0
set OLLAMA_KEEP_ALIVE=30m
set OLLAMA_MAX_LOADED_MODELS=1
set OLLAMA_NUM_PARALLEL=1
set OLLAMA_HOST=0.0.0.0:11434
set OLLAMA_ORIGINS=*

REM Run Ollama in foreground so Windows Task Scheduler (AltaOllamaServe) tracks & restarts it 24/7
if exist "C:\Users\aviva\AppData\Local\Programs\Ollama\ollama.exe" (
  "C:\Users\aviva\AppData\Local\Programs\Ollama\ollama.exe" serve
) else (
  ollama serve
)
