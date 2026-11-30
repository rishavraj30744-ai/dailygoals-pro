@echo off
cd /d "%~dp0"
echo Building DailyGoalsPro.exe...
pip install pyinstaller
pyinstaller --noconfirm --onefile --noconsole ^
  --name "DailyGoalsPro" ^
  --icon "assets\app_icon.ico" ^
  --add-data "web;web" ^
  --add-data "assets;assets" ^
  daily_goals_app.py
echo.
echo Build complete! Executable is inside dist\DailyGoalsPro.exe
pause
