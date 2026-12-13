@echo off
REM Headless-safe Intel Arc A370M GPU launcher for Ollama (no timeout.exe, safe for Task Scheduler & Node spawn)
taskkill /F /IM "ollama app.exe" >nul 2>&1
taskkill /F /IM "ollama.exe" >nul 2>&1
ping -n 3 127.0.0.1 >nul

REM Enable Intel Arc A370M GPU Vulkan offload 24/7 (stable 100% GPU config for 4 GB VRAM)
set OLLAMA_VULKAN=1
set OLLAMA_INTEL_GPU=1
set OLLAMA_FLASH_ATTENTION=0
set OLLAMA_KEEP_ALIVE=30m
set OLLAMA_MAX_LOADED_MODELS=1
set OLLAMA_NUM_PARALLEL=1
set OLLAMA_HOST=0.0.0.0:11434
set OLLAMA_ORIGINS=*

if exist "C:\Users\aviva\AppData\Local\Programs\Ollama\ollama.exe" (
  "C:\Users\aviva\AppData\Local\Programs\Ollama\ollama.exe" serve
) else (
  ollama serve
)
