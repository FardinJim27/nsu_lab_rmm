# ==============================================================================
# Lab RMM Agent — PowerShell
# Install on each lab PC to send heartbeats and event reports to the RMM server
# ==============================================================================
# SETUP:
#   1. Edit SERVER_URL below to point to your RMM server IP
#   2. Edit LAB_ROOM and SERIES to identify this PC's group
#   3. Run as Administrator, or install as a Scheduled Task (see README)
#
# INSTALL AS SCHEDULED TASK (run in admin PowerShell):
#   schtasks /create /tn "LabRMMAgent" /tr "powershell -ExecutionPolicy Bypass -NonInteractive -WindowStyle Hidden -File C:\RMM\agent.ps1" /sc onstart /ru SYSTEM /f
#   schtasks /run /tn "LabRMMAgent"
# ==============================================================================

# ─── CONFIGURATION ────────────────────────────────────────────────────────────
$SERVER_URL     = "http://10.102.11.213:3000"   # ← CHANGE THIS to your server IP
$LAB_ROOM       = "Auto"                       # (Automatically set by server based on IP)
$SERIES         = "Auto"                       # (Automatically set by server based on IP)
$HEARTBEAT_INTERVAL = 30                       # Seconds between heartbeats
$LOG_FILE       = "C:\RMM\agent.log"
$MAX_LOG_MB     = 5                            # Max log file size in MB
# ──────────────────────────────────────────────────────────────────────────────

# Create log directory
$LogDir = Split-Path $LOG_FILE
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }

function Write-Log {
    param([string]$Message, [string]$Level = "INFO")
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] [$Level] $Message"
    Add-Content -Path $LOG_FILE -Value $line -ErrorAction SilentlyContinue
    Write-Host $line

    # Rotate log if too large
    if ((Test-Path $LOG_FILE) -and ((Get-Item $LOG_FILE).Length -gt ($MAX_LOG_MB * 1MB))) {
        $backup = $LOG_FILE -replace '\.log$', '.old.log'
        Move-Item -Path $LOG_FILE -Destination $backup -Force -ErrorAction SilentlyContinue
    }
}

function Get-SystemMetrics {
    try {
        # CPU usage (average over 2 samples)
        $cpu1 = (Get-WmiObject -Class Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
        Start-Sleep -Milliseconds 500
        $cpu2 = (Get-WmiObject -Class Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
        $cpuPct = [math]::Round(($cpu1 + $cpu2) / 2, 1)

        # RAM
        $os = Get-WmiObject -Class Win32_OperatingSystem
        $ramTotalMB = [math]::Round($os.TotalVisibleMemorySize / 1024)
        $ramFreeMB  = [math]::Round($os.FreePhysicalMemory / 1024)
        $ramUsedMB  = $ramTotalMB - $ramFreeMB

        # Disk (C: drive)
        $disk = Get-WmiObject -Class Win32_LogicalDisk -Filter "DeviceID='C:'"
        $diskTotalGB = [math]::Round($disk.Size / 1GB, 1)
        $diskFreeGB  = [math]::Round($disk.FreeSpace / 1GB, 1)
        $diskUsedGB  = [math]::Round($diskTotalGB - $diskFreeGB, 1)

        # Uptime
        $os2 = Get-WmiObject -Class Win32_OperatingSystem
        $lastBoot = [Management.ManagementDateTimeConverter]::ToDateTime($os2.LastBootUpTime)
        $uptimeSec = [math]::Round(((Get-Date) - $lastBoot).TotalSeconds)

        # OS Version
        $osVer = (Get-WmiObject -Class Win32_OperatingSystem).Caption

        # IP Address (first non-loopback)
        $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
            $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.*'
        } | Select-Object -First 1).IPAddress

        return @{
            cpu_percent   = $cpuPct
            ram_used_mb   = $ramUsedMB
            ram_total_mb  = $ramTotalMB
            disk_used_gb  = $diskUsedGB
            disk_total_gb = $diskTotalGB
            uptime_seconds = $uptimeSec
            os_version    = $osVer
            ip_address    = $ip
        }
    } catch {
        Write-Log "Error collecting metrics: $_" "ERROR"
        return @{
            cpu_percent = 0; ram_used_mb = 0; ram_total_mb = 0
            disk_used_gb = 0; disk_total_gb = 0; uptime_seconds = 0
        }
    }
}

function Send-Heartbeat {
    param([string]$EventType = "heartbeat")

    $metrics = Get-SystemMetrics
    $hostname = $env:COMPUTERNAME

    $payload = @{
        hostname      = $hostname
        lab_room      = $LAB_ROOM
        series        = $SERIES
        ip_address    = $metrics.ip_address
        os_version    = $metrics.os_version
        cpu_percent   = $metrics.cpu_percent
        ram_used_mb   = $metrics.ram_used_mb
        ram_total_mb  = $metrics.ram_total_mb
        disk_used_gb  = $metrics.disk_used_gb
        disk_total_gb = $metrics.disk_total_gb
        uptime_seconds = $metrics.uptime_seconds
        event_type    = $EventType
    } | ConvertTo-Json

    try {
        $response = Invoke-RestMethod `
            -Uri "$SERVER_URL/api/heartbeat" `
            -Method POST `
            -Body $payload `
            -ContentType "application/json" `
            -TimeoutSec 10

        if ($EventType -ne "heartbeat") {
            Write-Log "Event '$EventType' sent successfully (PC ID: $($response.pc_id))"
        }
        return $true
    } catch {
        Write-Log "Failed to send $($EventType): $_" "WARN"
        return $false
    }
}

# ─── Shutdown / Restart Event Detection via WMI ───────────────────────────────

function Register-ShutdownEvents {
    try {
        # Register for system shutdown event (EventID 1074 = initiated shutdown/restart)
        $query = "SELECT * FROM __InstanceCreationEvent WITHIN 5 WHERE TargetInstance ISA 'Win32_NTLogEvent' AND TargetInstance.EventCode = 1074"

        Register-WmiEvent -Query $query -SourceIdentifier "RMM_Shutdown" -Action {
            $event = $EventArgs.NewEvent.TargetInstance
            $type = if ($event.Message -match "restart") { "restart" } else { "shutdown" }
            Write-Log "System event detected: $type"
            Send-Heartbeat -EventType $type
        } -ErrorAction SilentlyContinue

        Write-Log "Shutdown/restart event listener registered"
    } catch {
        Write-Log "Could not register WMI shutdown events: $_" "WARN"
        # Fallback: Register for system power events
        Register-EngineEvent -SourceIdentifier "PowerShell.Exiting" -Action {
            Write-Log "PowerShell exiting — sending shutdown event"
            Send-Heartbeat -EventType "shutdown"
        } | Out-Null
    }
}

# ─── Main Loop ────────────────────────────────────────────────────────────────

Write-Log "=== Lab RMM Agent starting ==="
Write-Log "Server:   $SERVER_URL"
Write-Log "Hostname: $env:COMPUTERNAME"
Write-Log "Lab Room: $LAB_ROOM"
Write-Log "Series:   $SERIES"
Write-Log "Interval: ${HEARTBEAT_INTERVAL}s"

# Register for shutdown events
Register-ShutdownEvents

# Send initial online heartbeat
Write-Log "Sending initial heartbeat..."
$success = Send-Heartbeat -EventType "heartbeat"
if ($success) { Write-Log "Server connected successfully!" }
else { Write-Log "Warning: Could not reach server at $SERVER_URL" "WARN" }

# Main heartbeat loop
Write-Log "Starting heartbeat loop..."
while ($true) {
    Start-Sleep -Seconds $HEARTBEAT_INTERVAL

    try {
        $sent = Send-Heartbeat -EventType "heartbeat"
        if (-not $sent) {
            Write-Log "Heartbeat failed — will retry next cycle" "WARN"
        }
    } catch {
        Write-Log "Unexpected error in heartbeat loop: $($_.Exception.Message)" "ERROR"
    }
}
