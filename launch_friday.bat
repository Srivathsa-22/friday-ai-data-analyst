
@echo off
title F.R.I.D.A.Y. AI Data Analyst Launcher

echo ========================================================
echo       Launching Stark Industries F.R.I.D.A.Y.
echo ========================================================

:: Project directory
set "PROJECT_DIR=C:\Users\sriva\OneDrive\Desktop\PROJECT\AI-DATA-ANALYST-AGENT"

:: Check project files
if not exist "%PROJECT_DIR%\venv\Scripts\activate.bat" (
    echo ERROR: Virtual environment not found.
    pause
    exit /b 1
)

if not exist "%PROJECT_DIR%\.env" (
    echo ERROR: .env file not found in project root.
    pause
    exit /b 1
)

:: Start FastAPI Backend
echo Starting F.R.I.D.A.Y. Backend...

start "F.R.I.D.A.Y. Backend" cmd /k "cd /d "%PROJECT_DIR%\backend" && call "%PROJECT_DIR%\venv\Scripts\activate.bat" && python -m uvicorn main:app --host 127.0.0.1 --port 8000"

:: Start React Frontend
echo Starting F.R.I.D.A.Y. Frontend...

start "F.R.I.D.A.Y. Frontend" cmd /k "cd /d "%PROJECT_DIR%\frontend" && npm run dev"

:: Wait for servers
echo Waiting for systems to initialize...
timeout /t 5 /nobreak >nul

:: Open application
start "" "http://localhost:5173"

echo ========================================================
echo F.R.I.D.A.Y. Launch commands executed.
echo ========================================================

pause
