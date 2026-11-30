$ErrorActionPreference = "Stop"
Set-Location "C:\Users\DELL\DailyGoalsApp"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "Git is not installed yet. Install Git + GitHub CLI first:" -ForegroundColor Yellow
    Write-Host "  winget install Git.Git GitHub.cli"
    exit 1
}

if (-not (Test-Path ".git")) {
    git init
    git branch -M main
}

git add .
git commit -m "Deploy DailyGoals Pro desktop and mobile PWA"

if (Get-Command gh -ErrorAction SilentlyContinue) {
    gh auth status 2>$null
    if ($LASTEXITCODE -ne 0) {
        gh auth login
    }
    $remote = git remote get-url origin 2>$null
    if (-not $remote) {
        gh repo create dailygoals-pro --public --source=. --remote=origin --push
    } else {
        git push -u origin main
    }
    Write-Host "Pushed! Enable Settings -> Pages -> Source: GitHub Actions in your repo." -ForegroundColor Green
} else {
    Write-Host "Repo committed locally. Add your GitHub remote and push:" -ForegroundColor Cyan
    Write-Host "  git remote add origin https://github.com/<USERNAME>/dailygoals-pro.git"
    Write-Host "  git push -u origin main"
}
