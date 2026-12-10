@echo off
REM One-time setup: Python packages, npm packages, and the three databases.
REM Needs: Python 3.12+, Node 20+, MySQL 8 running on 3306, MongoDB 7 running as replica set rs0 on 27017.
REM Existing databases other than findback/findback_test/rescuelink/rescuelink_test are never touched.
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" python -m venv .venv || exit /b 1
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || exit /b 1

for %%A in (findback rescuelink queuewise) do (
  echo Installing %%A frontend packages...
  pushd %%A\frontend && call npm install --no-audit --no-fund --loglevel=error && popd
)

echo.
echo === FindBack (MySQL) ===
echo An account that can create databases and users is needed once, to create findback_app.
set /p MYSQL_ADMIN_USER=MySQL admin user [root]:
if "%MYSQL_ADMIN_USER%"=="" set MYSQL_ADMIN_USER=root
for /f "usebackq delims=" %%p in (`powershell -NoProfile -Command "$s=Read-Host 'MySQL admin password' -AsSecureString; [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))"`) do set MYSQL_ADMIN_PASSWORD=%%p
pushd findback\backend && "..\..\.venv\Scripts\python.exe" setup_db.py & popd
set MYSQL_ADMIN_PASSWORD=

echo.
echo === RescueLink (MongoDB) ===
pushd rescuelink\backend && "..\..\.venv\Scripts\python.exe" setup_db.py & popd

echo.
echo === QueueWise (SQLite) ===
pushd queuewise\backend && "..\..\.venv\Scripts\python.exe" setup_db.py & popd

echo.
echo Setup finished. Run start-all.bat.
endlocal
