@echo off
chcp 65001 >nul
set "CODEX_HOME=%~dp0codex-home"
set "OPENAI_API_KEY=dumate-local-key"
powershell -NoProfile -Command "if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 8787 -InformationLevel Quiet)) { Start-Process -FilePath 'node' -ArgumentList '%~dp0..\bridge\bridge.mjs' -WindowStyle Minimized }"
codex %*
