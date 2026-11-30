$ErrorActionPreference = "Stop"

$desktop = [Environment]::GetFolderPath("Desktop")
if ([string]::IsNullOrWhiteSpace($desktop)) {
    $desktop = Join-Path $env:USERPROFILE "Desktop"
}

$shortcutPath = Join-Path $desktop "DailyGoals Pro.lnk"
$pythonw = "C:\Users\DELL\AppData\Local\Python\bin\pythonw.exe"
$scriptPath = "C:\Users\DELL\DailyGoalsApp\DailyGoalsPro.pyw"
$workDir = "C:\Users\DELL\DailyGoalsApp"
$iconPath = "C:\Users\DELL\DailyGoalsApp\assets\app_icon.ico"

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $pythonw
$shortcut.Arguments = "`"$scriptPath`""
$shortcut.WorkingDirectory = $workDir
$shortcut.IconLocation = "$iconPath, 0"
$shortcut.Description = "DailyGoals Pro - Personal Execution OS"
$shortcut.Save()

Write-Output "SHORTCUT_CREATED=$shortcutPath"
