@echo off
rem mighty_feed for Windows: double-click this file to start.
title mighty_feed
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 goto trypython
py --version >nul 2>nul
if errorlevel 1 (
  echo Python is not fully installed yet. Installing it now, this takes a minute...
  py install default
)
py reader.py
goto end
:trypython
where python >nul 2>nul
if errorlevel 1 goto nopython
python reader.py
goto end
:nopython
echo.
echo mighty_feed needs Python, which is free.
echo Your browser will open the download page. Install it, tick "Add python.exe to PATH",
echo then double-click start-windows.bat again.
start "" https://www.python.org/downloads/
:end
echo.
pause
