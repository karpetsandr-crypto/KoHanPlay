@echo off
set "SRC=%~dp0"
set "DST=%ProgramFiles%\KoHanPlaySensors"
echo KoHanPlay: установка компонентов, не закрывайте окно
if exist "%SRC%PawnIO_setup.exe" start "" /wait "%SRC%PawnIO_setup.exe"
if exist "%SRC%KoHanSensors.exe" (
  mkdir "%DST%" 2>nul
  copy /y "%SRC%KoHanSensors.exe*" "%DST%" >nul
  copy /y "%SRC%*.dll" "%DST%" >nul
  schtasks /create /f /tn KoHanPlaySensors /sc once /st 00:00 /rl highest /tr "\"%DST%\KoHanSensors.exe\"" >nul
)
powershell -NoProfile -Command "Add-LocalGroupMember -SID S-1-5-32-559 -Member '%~1' -ErrorAction SilentlyContinue"
sc query ViGEmBus >nul 2>&1 || start "" /wait "%SRC%ViGEmBus_setup.exe"
if not exist "%ProgramFiles%\Sunshine\sunshine.exe" msiexec /i "%SRC%Sunshine.msi" /passive /norestart
exit /b 0
