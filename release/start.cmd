@echo off
rem Starts Troop from this folder. Then open http://localhost:4747
cd /d "%~dp0"
for /f "delims=" %%v in ('dir /b /ad /on versions') do (
  "versions\%%v\node.exe" launcher.mjs || pause
  goto :eof
)
echo No Troop version found in the versions folder. Install Troop again.
pause
