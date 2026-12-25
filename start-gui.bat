@echo off
chcp 65001 >nul
cd /d "%~dp0.."
if not defined DUMATE_BRIDGE_KEY set "DUMATE_BRIDGE_KEY=dumate-local-key"
if not defined DUMATE_BRIDGE_PORT set "DUMATE_BRIDGE_PORT=8787"
node gui\gui.mjs --open
pause
