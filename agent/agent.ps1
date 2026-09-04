# ==============================================================================
# Lab RMM Agent — PowerShell
# Install on each lab PC to send heartbeats and event reports to the RMM server
# ==============================================================================
# QUICK INSTALL (Run as Administrator in PowerShell):
#   powershell -ExecutionPolicy Bypass -File C:\RMM\agent.ps1 -Install
#
# OR ONE-LINER INSTALL:
#   New-Item -ItemType Directory -Force -Path "C:\RMM";
#   Invoke-WebRequest -Uri "http://10.102.11.213:3000/agent.ps1" -OutFile "C:\RMM\agent.ps1" -UseBasicParsing;
#   Unblock-File -Path "C:\RMM\agent.ps1";
#   powershell -ExecutionPolicy Bypass -File C:\RMM\agent.ps1 -Install
# ==============================================================================

param(
    [switch]$Install,
    [switch]$Uninstall,
    [string]$ServerUrl
)

# Enable TLS 1.2 and TLS 1.3 for secure HTTPS communication
try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]'Tls12,Tls13'
} catch {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}

# ─── CONFIGURATION ────────────────────────────────────────────────────────────
$SERVER_URL         = "http://10.102.11.213:3000"   # Default fallback URL
$LAB_ROOM           = "Auto"                       # (Automatically set by server based on IP)
$SERIES             = "Auto"                       # (Automatically set by server based on IP)
$HEARTBEAT_INTERVAL = 30                           # Seconds between regular heartbeats
$LOG_FILE           = "C:\RMM\agent.log"
$MAX_LOG_MB         = 5                            # Max log file size in MB

# Load persistent config if present
$ConfigFile = "C:\RMM\config.json"
if (Test-Path $ConfigFile) {
    try {
        $savedConfig = Get-Content -Path $ConfigFile -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
        if ($savedConfig.server_url) { $SERVER_URL = $savedConfig.server_url }
        if ($savedConfig.lab_room)   { $LAB_ROOM   = $savedConfig.lab_room }
        if ($savedConfig.series)     { $SERIES     = $savedConfig.series }
    } catch {}
}

# If explicitly passed via -ServerUrl parameter, use it and save
if ($ServerUrl -and ($ServerUrl.Trim().Length -gt 0)) {
    $SERVER_URL = $ServerUrl.Trim()
}

$SERVER_URL = $SERVER_URL.Trim().TrimEnd('/')
# ──────────────────────────────────────────────────────────────────────────────

# ─── SELF-INSTALL / UNINSTALL ─────────────────────────────────────────────────

if ($Install) {
    Write-Host "Installing Lab RMM Agent as high-reliability Scheduled Task..." -ForegroundColor Cyan
    Write-Host "Configured Server URL: $SERVER_URL" -ForegroundColor Yellow

    $AgentDir = "C:\RMM"
    $AgentPath = "$AgentDir\agent.ps1"

    if (-not (Test-Path $AgentDir)) {
        New-Item -ItemType Directory -Path $AgentDir -Force | Out-Null
    }

    # Save persistent config
    try {
        @{
            server_url = $SERVER_URL
            lab_room   = $LAB_ROOM
            series     = $SERIES
            installed  = (Get-Date -Format "yyyy-MM-dd HH:mm:ss")
        } | ConvertTo-Json | Set-Content -Path "$AgentDir\config.json" -Force -ErrorAction SilentlyContinue
    } catch {}

    # If current script is not in C:\RMM\agent.ps1, copy it
    if ($PSCommandPath -and ($PSCommandPath -ne $AgentPath)) {
        Copy-Item -Path $PSCommandPath -Destination $AgentPath -Force
    }

    Unblock-File -Path $AgentPath -ErrorAction SilentlyContinue

    # Remove existing task if present
    schtasks /delete /tn "LabRMMAgent" /f 2>$null | Out-Null

    # Create task triggered on BOTH System Startup and User Logon (ensures Fast Startup resume coverage)
    $taskArgs = "-ExecutionPolicy Bypass -WindowStyle Hidden -NonInteractive -File `"$AgentPath`" -ServerUrl `"$SERVER_URL`""

    try {
        $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $taskArgs
        
        $trigStartup = New-ScheduledTaskTrigger -AtStartup
        $trigLogon   = New-ScheduledTaskTrigger -AtLogOn

        $settings = New-ScheduledTaskSettingsSet `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit 0 `
            -RestartCount 99 `
            -RestartInterval (New-TimeSpan -Minutes 1) `
            -MultipleInstances IgnoreNew

        Register-ScheduledTask -TaskName "LabRMMAgent" `
            -Action $action `
            -Trigger @($trigStartup, $trigLogon) `
            -Settings $settings `
            -User "SYSTEM" `
            -RunLevel Highest `
            -Force | Out-Null

        Write-Host "✅ Scheduled task 'LabRMMAgent' registered with AtStartup + AtLogon triggers!" -ForegroundColor Green
    } catch {
        Write-Warning "Falling back to schtasks command: $_"
        schtasks /create /tn "LabRMMAgent" /tr "powershell $taskArgs" /sc onstart /ru SYSTEM /rl HIGHEST /f | Out-Null
    }

    # Start task now
    schtasks /run /tn "LabRMMAgent" 2>$null | Out-Null
    Write-Host "✅ Lab RMM Agent installed and started successfully!" -ForegroundColor Green
    exit 0
}

if ($Uninstall) {
    Write-Host "Stopping and removing Lab RMM Agent..." -ForegroundColor Yellow
    schtasks /end /tn "LabRMMAgent" 2>$null | Out-Null
    schtasks /delete /tn "LabRMMAgent" /f 2>$null | Out-Null
    Stop-Process -Name powershell -Filter "CommandLine -like '*agent.ps1*'" -ErrorAction SilentlyContinue
    Write-Host "✅ Lab RMM Agent uninstalled." -ForegroundColor Green
    exit 0
}

# ─── SINGLE INSTANCE MUTEX ────────────────────────────────────────────────────
# Prevents multiple background copies from running concurrently
$mutexName = "Global\LabRMMAgent_Mutex"
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)
if (-not $createdNew) {
    # Another instance is already running
    exit 0
}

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

function Wait-ForNetwork {
    Write-Log "Verifying network adapter readiness..."
    $maxAttempts = 15
    $attempt = 0
    while ($attempt -lt $maxAttempts) {
        $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
            $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.*'
        } | Select-Object -First 1).IPAddress

        if ($ip) {
            Write-Log "Network ready (IPv4: $ip)"
            return $ip
        }
        $attempt++
        Start-Sleep -Seconds 2
    }
    Write-Log "Network not immediately available after 30s, continuing anyway..." "WARN"
    return ""
}

function Get-SystemMetrics {
    try {
        # CPU usage (average over 2 samples)
        $cpu1 = (Get-WmiObject -Class Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average).Average
        Start-Sleep -Milliseconds 400
        $cpu2 = (Get-WmiObject -Class Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average).Average
        $cpuPct = [math]::Round(($cpu1 + $cpu2) / 2, 1)

        # RAM
        $os = Get-WmiObject -Class Win32_OperatingSystem -ErrorAction SilentlyContinue
        $ramTotalMB = [math]::Round($os.TotalVisibleMemorySize / 1024)
        $ramFreeMB  = [math]::Round($os.FreePhysicalMemory / 1024)
        $ramUsedMB  = $ramTotalMB - $ramFreeMB

        # Disk (C: drive)
        $disk = Get-WmiObject -Class Win32_LogicalDisk -Filter "DeviceID='C:'" -ErrorAction SilentlyContinue
        $diskTotalGB = [math]::Round($disk.Size / 1GB, 1)
        $diskFreeGB  = [math]::Round($disk.FreeSpace / 1GB, 1)
        $diskUsedGB  = [math]::Round($diskTotalGB - $diskFreeGB, 1)

        # Uptime
        $os2 = Get-WmiObject -Class Win32_OperatingSystem -ErrorAction SilentlyContinue
        $lastBoot = [Management.ManagementDateTimeConverter]::ToDateTime($os2.LastBootUpTime)
        $uptimeSec = [math]::Round(((Get-Date) - $lastBoot).TotalSeconds)

        # OS Version
        $osVer = (Get-WmiObject -Class Win32_OperatingSystem -ErrorAction SilentlyContinue).Caption

        # IP Address (first non-loopback)
        $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
            $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.*'
        } | Select-Object -First 1).IPAddress

        return @{
            cpu_percent    = $cpuPct
            ram_used_mb    = $ramUsedMB
            ram_total_mb   = $ramTotalMB
            disk_used_gb   = $diskUsedGB
            disk_total_gb  = $diskTotalGB
            uptime_seconds = $uptimeSec
            os_version     = $osVer
            ip_address     = ($ip -or "")
        }
    } catch {
        Write-Log "Error collecting metrics: $_" "ERROR"
        return @{
            cpu_percent = 0; ram_used_mb = 0; ram_total_mb = 0
            disk_used_gb = 0; disk_total_gb = 0; uptime_seconds = 0
            os_version = ""; ip_address = ""
        }
    }
}

function Send-Heartbeat {
    param([string]$EventType = "heartbeat")

    $metrics = Get-SystemMetrics
    $hostname = $env:COMPUTERNAME

    $payload = @{
        hostname       = $hostname
        lab_room       = $LAB_ROOM
        series         = $SERIES
        ip_address     = $metrics.ip_address
        os_version     = $metrics.os_version
        cpu_percent    = $metrics.cpu_percent
        ram_used_mb    = $metrics.ram_used_mb
        ram_total_mb   = $metrics.ram_total_mb
        disk_used_gb   = $metrics.disk_used_gb
        disk_total_gb  = $metrics.disk_total_gb
        uptime_seconds = $metrics.uptime_seconds
        event_type     = $EventType
    } | ConvertTo-Json

    try {
        $response = Invoke-RestMethod `
            -Uri "$SERVER_URL/api/heartbeat" `
            -Method POST `
            -Body $payload `
            -ContentType "application/json" `
            -TimeoutSec 10 `
            -UseBasicParsing

        if ($EventType -ne "heartbeat") {
            Write-Log "Event '$EventType' sent successfully (Server PC ID: $($response.pc_id))" "SUCCESS"
        }
        return $true
    } catch {
        Write-Log "Failed to send $($EventType): $_" "WARN"
        return $false
    }
}

# ─── System Shutdown / Restart Detection via WMI ───────────────────────────────

function Register-ShutdownEvents {
    try {
        # EventID 1074 = user or system initiated shutdown / restart
        $query = "SELECT * FROM __InstanceCreationEvent WITHIN 5 WHERE TargetInstance ISA 'Win32_NTLogEvent' AND TargetInstance.EventCode = 1074"

        Register-WmiEvent -Query $query -SourceIdentifier "RMM_Shutdown" -Action {
            $event = $EventArgs.NewEvent.TargetInstance
            $type = if ($event.Message -match "restart") { "restart" } else { "shutdown" }
            Write-Log "System shutdown/restart event detected: $type"
            Send-Heartbeat -EventType $type
        } -ErrorAction SilentlyContinue

        Write-Log "Shutdown/restart listener active"
    } catch {
        Write-Log "Could not register WMI shutdown listener: $_" "WARN"
    }
}

# ─── Fast Startup / Sleep Resume Detection via WMI ────────────────────────────

function Register-ResumeEvents {
    try {
        # Win32_PowerManagementEvent:
        # EventType 7 = Resume from Suspend / Fast Startup
        # EventType 18 = Resume Automatic
        $query = "SELECT * FROM Win32_PowerManagementEvent WHERE EventType = 7 OR EventType = 18"

        Register-WmiEvent -Query $query -SourceIdentifier "RMM_Resume" -Action {
            Write-Log "Power resume / wake event detected! Announcing online status..."
            Start-Sleep -Seconds 3
            Wait-ForNetwork
            Send-Heartbeat -EventType "online"
        } -ErrorAction SilentlyContinue

        Write-Log "Power resume listener active"
    } catch {
        Write-Log "Could not register WMI power resume listener: $_" "WARN"
    }
}

# ─── Main Execution ───────────────────────────────────────────────────────────

Write-Log "=== Lab RMM Agent starting ==="
Write-Log "Server:   $SERVER_URL"
Write-Log "Hostname: $env:COMPUTERNAME"
Write-Log "Lab Room: $LAB_ROOM"
Write-Log "Series:   $SERIES"
Write-Log "Interval: ${HEARTBEAT_INTERVAL}s"

# Register background event listeners
Register-ShutdownEvents
Register-ResumeEvents

# Wait for network interface initialization at boot
Wait-ForNetwork

# Send initial explicit ONLINE event to guarantee server detects startup
Write-Log "Sending startup ONLINE announcement..."
$success = Send-Heartbeat -EventType "online"
if ($success) {
    Write-Log "Server acknowledged PC is ONLINE!" "SUCCESS"
} else {
    Write-Log "Server not reachable yet, will continue retrying in heartbeat loop" "WARN"
}

# Continuous heartbeat loop
Write-Log "Starting heartbeat loop..."
while ($true) {
    Start-Sleep -Seconds $HEARTBEAT_INTERVAL

    try {
        $sent = Send-Heartbeat -EventType "heartbeat"
        if (-not $sent) {
            Write-Log "Heartbeat failed — server unreachable. Will retry next cycle." "WARN"
        }
    } catch {
        Write-Log "Heartbeat loop exception: $($_.Exception.Message)" "ERROR"
    }
}
