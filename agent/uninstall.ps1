#Requires -RunAsAdministrator

# SERVER_URL_PLACEHOLDER
if (-not $SERVER_URL) { $SERVER_URL = "http://10.102.11.213:3000" }

Write-Host "Uninstalling Lab RMM Agent..." -ForegroundColor Cyan

# Notify the server to remove this PC from the dashboard
try {
    Write-Host "Notifying server to remove PC from dashboard..." -ForegroundColor Yellow
    $payload = @{ hostname = $env:COMPUTERNAME } | ConvertTo-Json
    Invoke-RestMethod -Uri "$SERVER_URL/api/uninstall" -Method POST -Body $payload -ContentType "application/json" -UseBasicParsing -TimeoutSec 5 | Out-Null
    Write-Host "[OK] Server notified successfully." -ForegroundColor Green
} catch {
    Write-Host "[WARN] Could not notify server: $_" -ForegroundColor DarkYellow
}

# Stop and delete the scheduled task
Write-Host "Stopping and removing scheduled task 'LabRMMAgent'..." -ForegroundColor Yellow
schtasks /end /tn "LabRMMAgent" 2>$null | Out-Null
schtasks /delete /tn "LabRMMAgent" /f 2>$null | Out-Null

# Remove the registry fallback
try {
    Write-Host "Removing registry startup entry..." -ForegroundColor Yellow
    Remove-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" -Name "LabRMMAgent" -Force -ErrorAction SilentlyContinue
} catch {}

# Kill any running agent processes
Write-Host "Stopping any running agent processes..." -ForegroundColor Yellow
try {
    # Stop processes that match our script name
    Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%agent.ps1%'" | Invoke-CimMethod -MethodName Terminate | Out-Null
} catch {}

# Optional: Cleanup the directory if requested
$rmmPath = "C:\RMM"
if (Test-Path $rmmPath) {
    # Delete everything inside except this uninstaller script if it's currently running from there
    Write-Host "Cleaning up files in $rmmPath..." -ForegroundColor Yellow
    Get-ChildItem -Path $rmmPath | Where-Object { $_.FullName -ne $PSCommandPath } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    
    # If the uninstaller isn't running from inside C:\RMM, we can delete the whole folder
    if ($PSCommandPath -notlike "$rmmPath\*") {
        Remove-Item -Path $rmmPath -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        Write-Host "NOTE: Leaving uninstaller script intact since it is currently running." -ForegroundColor Gray
    }
}

Write-Host "Lab RMM Agent successfully uninstalled!" -ForegroundColor Green
Start-Sleep -Seconds 3
exit 0
