@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not defined DUMATE_BRIDGE_KEY set "DUMATE_BRIDGE_KEY=dumate-local-key"
if not defined DUMATE_BRIDGE_PORT set "DUMATE_BRIDGE_PORT=8787"
echo DuMate bridge: http://127.0.0.1:%DUMATE_BRIDGE_PORT%/v1  key=%DUMATE_BRIDGE_KEY%
node bridge.mjs
pause
