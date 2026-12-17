@echo off
cd /d "%~dp0"
if not exist "%~dp0OpenMediaRenamer.lnk" (
  powershell -NoProfile -WindowStyle Hidden -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('%~dp0OpenMediaRenamer.lnk'); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = '//B //Nologo ""%~dp0launch.vbs""'; $sc.WorkingDirectory = '%~dp0'; $sc.IconLocation = '%~dp0public\favicon.ico,0'; $sc.Description = 'OpenMediaRenamer'; $sc.Save()"
)
start "" wscript.exe //B //Nologo "%~dp0launch.vbs"
exit
