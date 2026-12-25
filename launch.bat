@echo off
cd /d "%~dp0"
if not exist "venv\Scripts\python.exe" (
    python -m venv venv
    venv\Scripts\pip install -r requirements.txt
)
if not exist "data" mkdir data
if not exist "%USERPROFILE%\Desktop\League Ledger Vol. 2.lnk" (
    powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('%USERPROFILE%\Desktop\League Ledger Vol. 2.lnk');$s.TargetPath='%~dp0launch.bat';$s.WorkingDirectory='%~dp0';$s.Description='League Ledger Vol. 2 (NHL, MLB & MLS)';$s.Save()" >nul 2>&1
)
if not exist "data\llppd.db" venv\Scripts\python.exe scripts\init_db.py

for /f "tokens=1,2 delims=:" %%a in ('venv\Scripts\python.exe scripts\port_helper.py') do (
    set "STATE=%%a"
    set "PORT=%%b"
)
if "%PORT%"=="" set "PORT=4181"

if /i not "%STATE%"=="RUNNING" (
    start "" /b venv\Scripts\python.exe main.py
    timeout /t 2 /nobreak >nul
)
start "" "http://127.0.0.1:%PORT%"
