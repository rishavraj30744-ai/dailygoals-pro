@echo off
cd /d "%~dp0"
if exist "C:\Users\DELL\AppData\Local\Python\bin\pythonw.exe" (
    start "" "C:\Users\DELL\AppData\Local\Python\bin\pythonw.exe" "%~dp0DailyGoalsPro.pyw"
) else (
    start "" pythonw "%~dp0DailyGoalsPro.pyw"
)
