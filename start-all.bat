@echo off
REM Starts the six services of the three independent systems, each in its own window.
REM   FindBack   : API http://localhost:8001 (MySQL)    web http://localhost:3000
REM   RescueLink : API http://localhost:8002 (MongoDB)  web http://localhost:3001
REM   QueueWise  : API http://localhost:8003 (SQLite)   web http://localhost:3002
REM Run setup-all.bat once before the first start.
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Python environment missing. Run setup-all.bat first.
  exit /b 1
)

set BUSY=0
for %%P in (3000 3001 3002 8001 8002 8003) do (
  netstat -ano | findstr /R /C:"127.0.0.1:%%P .*LISTENING" /C:"0.0.0.0:%%P .*LISTENING" /C:"\[::1\]:%%P .*LISTENING" /C:"\[::\]:%%P .*LISTENING" >nul && (
    echo Port %%P is already in use.
    set BUSY=1
  )
)
if "%BUSY%"=="1" (
  echo.
  echo Some ports are busy. Run stop-all.bat if an older copy is running, or free the ports listed above.
  exit /b 1
)

set PY=%~dp0.venv\Scripts\python.exe

start "FindBack API :8001"   /D "%~dp0findback\backend"   "%PY%" -m uvicorn app.main:app --host 127.0.0.1 --port 8001
start "RescueLink API :8002" /D "%~dp0rescuelink\backend" "%PY%" -m uvicorn app.main:app --host 127.0.0.1 --port 8002
start "QueueWise API :8003"  /D "%~dp0queuewise\backend"  "%PY%" -m uvicorn app.main:app --host 127.0.0.1 --port 8003

start "FindBack web :3000"   /D "%~dp0findback\frontend"   cmd /c npm run dev
start "RescueLink web :3001" /D "%~dp0rescuelink\frontend" cmd /c npm run dev
start "QueueWise web :3002"  /D "%~dp0queuewise\frontend"  cmd /c npm run dev

echo.
echo Started. Give the services a few seconds, then open:
echo   FindBack    http://localhost:3000   API docs http://localhost:8001/docs
echo   RescueLink  http://localhost:3001   API docs http://localhost:8002/docs
echo   QueueWise   http://localhost:3002   API docs http://localhost:8003/docs
echo Run stop-all.bat to stop all six.
endlocal
