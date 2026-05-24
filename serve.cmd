@echo off
setlocal
cd /d "%~dp0"
echo Starting Vision Gesture Arduino Lab at http://localhost:5173
python -m http.server 5173
