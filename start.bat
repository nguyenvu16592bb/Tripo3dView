@echo off
REM Mo TRIPO 3D Studio: http://127.0.0.1:8787
REM Tuy chon: set BLENDER_PATH=C:\Program Files\Blender Foundation\Blender 4.2\blender.exe
cd /d "%~dp0"
start "" http://127.0.0.1:8787/
python backend\server.py %*
