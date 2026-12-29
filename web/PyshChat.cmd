@echo off
setlocal
cd /d "%~dp0"
set "NODE_OPTIONS="
set "NODE_PATH="
echo Pysh Chat Web - keep this window open while chatting.
echo Close this window to disconnect.
".\node.exe" ".\web\server.js" --open
if errorlevel 1 pause
