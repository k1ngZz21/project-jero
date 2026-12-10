@echo off
REM Stops the six services started by start-all.bat (ports 3000-3002 and 8001-8003).
REM Only processes whose command line points into THIS project folder are stopped, so another
REM program that happens to use one of these ports is left alone. MySQL and MongoDB keep running.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Resolve-Path '.').Path.ToLower();" ^
  "foreach ($port in 3000,3001,3002,8001,8002,8003) {" ^
  "  $pids = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique;" ^
  "  foreach ($id in $pids) {" ^
  "    $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$id\";" ^
  "    if ($p -and $p.CommandLine -and $p.CommandLine.ToLower().Contains($root)) {" ^
  "      Write-Host \"Stopping port $port (PID $id)\"; taskkill /PID $id /T /F | Out-Null" ^
  "    } elseif ($p) { Write-Host \"Port $port is used by another program (PID $id, $($p.Name)); left running.\" }" ^
  "  }" ^
  "}"
echo Done.
endlocal
