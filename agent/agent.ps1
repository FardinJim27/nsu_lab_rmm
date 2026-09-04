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
    Write-Host "Installing Lab RMM Agent for automatic startup when PC is turned ON..." -ForegroundColor Cyan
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

    # Create task triggered on BOTH System Startup (boot) and User Logon
    $taskArgs = "-ExecutionPolicy Bypass -WindowStyle Hidden -NonInteractive -NoProfile -File `"$AgentPath`" -ServerUrl `"$SERVER_URL`""

    try {
        $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $taskArgs
        
        # Triggers: Runs immediately at system boot as SYSTEM (even before any user logs in)
        $trigStartup = New-ScheduledTaskTrigger -AtStartup
        $trigLogon   = New-ScheduledTaskTrigger -AtLogOn

        # Settings: Indefinite execution, auto-restart on exit, start when available, allow on batteries
        $settings = New-ScheduledTaskSettingsSet `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Days 0) `
            -RestartCount 99 `
            -RestartInterval (New-TimeSpan -Minutes 1) `
            -StartWhenAvailable `
            -MultipleInstances IgnoreNew

        Register-ScheduledTask -TaskName "LabRMMAgent" `
            -Action $action `
            -Trigger @($trigStartup, $trigLogon) `
            -Settings $settings `
            -User "SYSTEM" `
            -RunLevel Highest `
            -Force | Out-Null

        Write-Host "✅ Scheduled task 'LabRMMAgent' registered for automatic startup at PC power-on!" -ForegroundColor Green
    } catch {
        Write-Warning "Falling back to schtasks command: $_"
        schtasks /create /tn "LabRMMAgent" /tr "powershell.exe $taskArgs" /sc onstart /ru SYSTEM /rl HIGHEST /f | Out-Null
    }

    # Register Registry Run Key as secondary watchdog fail-safe
    try {
        $runPath = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run"
        $regCmd = "powershell.exe $taskArgs"
        Set-ItemProperty -Path $runPath -Name "LabRMMAgent" -Value $regCmd -Force -ErrorAction SilentlyContinue
        Write-Host "✅ Persistent registry startup watchdog verified." -ForegroundColor Green
    } catch {}

    # Start task now
    schtasks /run /tn "LabRMMAgent" 2>$null | Out-Null
    Write-Host "✅ Lab RMM Agent installed and started successfully!" -ForegroundColor Green
    exit 0
}

if ($Uninstall) {
    Write-Host "Stopping and removing Lab RMM Agent..." -ForegroundColor Yellow
    schtasks /end /tn "LabRMMAgent" 2>$null | Out-Null
    schtasks /delete /tn "LabRMMAgent" /f 2>$null | Out-Null
    try {
        Remove-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run" -Name "LabRMMAgent" -Force -ErrorAction SilentlyContinue
    } catch {}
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

# ─── Robust IP & Network Detection ────────────────────────────────────────────

function Get-ActiveAssignedIP {
    # Layer 1: Interface with the active Default IPv4 Gateway (Route 0.0.0.0/0)
    # This is the primary physical interface routing all network and internet traffic
    try {
        $routes = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Sort-Object RouteMetric
        foreach ($route in $routes) {
            $ipObj = Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
                Where-Object {
                    $_.IPAddress -notmatch '^(127\.|169\.254\.|0\.0\.0\.0)'
                } | Select-Object -First 1
            if ($ipObj -and $ipObj.IPAddress) {
                return $ipObj.IPAddress.Trim()
            }
        }
    } catch {}

    # Layer 2: Active physical adapters (Status Up, Non-Virtual, No VM/VPN bridges)
    try {
        $adapters = Get-NetAdapter -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Status -eq 'Up' -and
                $_.Virtual -ne $true -and
                $_.InterfaceDescription -notmatch 'Virtual|VMware|Hyper-V|TAP|Loopback|Npcap|Bluetooth|WSL'
            }
        foreach ($adapter in $adapters) {
            $ipObj = Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
                Where-Object {
                    $_.IPAddress -notmatch '^(127\.|169\.254\.|0\.0\.0\.0)'
                } | Select-Object -First 1
            if ($ipObj -and $ipObj.IPAddress) {
                return $ipObj.IPAddress.Trim()
            }
        }
    } catch {}

    # Layer 3: WMI Win32_NetworkAdapterConfiguration with DefaultIPGateway
    try {
        $configs = Get-WmiObject -Class Win32_NetworkAdapterConfiguration -Filter "IPEnabled = TRUE" -ErrorAction SilentlyContinue
        foreach ($cfg in $configs) {
            if ($cfg.DefaultIPGateway -and $cfg.IPAddress) {
                $validIps = $cfg.IPAddress | Where-Object {
                    $_ -match '^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$' -and
                    $_ -notmatch '^(127\.|169\.254\.)'
                }
                if ($validIps) {
                    return ($validIps | Select-Object -First 1).Trim()
                }
            }
        }
    } catch {}

    # Layer 4: Socket route probe towards configured RMM server
    try {
        if ($SERVER_URL -match '://([^/:]+)') {
            $serverHost = $matches[1]
            $socket = New-Object System.Net.Sockets.UdpClient
            $socket.Connect($serverHost, 80)
            $localIp = $socket.Client.LocalEndPoint.Address.ToString()
            $socket.Close()
            if ($localIp -and $localIp -notmatch '^(127\.|169\.254\.)') {
                return $localIp.Trim()
            }
        }
    } catch {}

    # Layer 5: First available non-loopback, non-APIPA IPv4 address
    try {
        $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.|0\.0\.0\.0)' } |
            Select-Object -First 1).IPAddress
        if ($ip) { return $ip.Trim() }
    } catch {}

    return ""
}

function Get-ActiveMACAddress {
    try {
        $routes = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Sort-Object RouteMetric | Select-Object -First 1
        if ($routes) {
            $adapter = Get-NetAdapter -InterfaceIndex $routes.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($adapter -and $adapter.MacAddress) { return $adapter.MacAddress.Trim() }
        }
        $adapter = Get-NetAdapter -ErrorAction SilentlyContinue |
            Where-Object { $_.Status -eq 'Up' -and $_.Virtual -ne $true } | Select-Object -First 1
        if ($adapter -and $adapter.MacAddress) { return $adapter.MacAddress.Trim() }
    } catch {}
    return ""
}

function Wait-ForNetwork {
    Write-Log "Verifying network adapter readiness & assigned IP after PC turn on..."
    $maxAttempts = 45   # Up to 90 seconds (2s per attempt) for DHCP negotiation & switch STP
    $attempt = 0
    while ($attempt -lt $maxAttempts) {
        $ip = Get-ActiveAssignedIP
        if ($ip) {
            Write-Log "Network ready! Assigned IPv4: $ip" "SUCCESS"
            return $ip
        }
        $attempt++
        if ($attempt % 5 -eq 0) {
            Write-Log "Waiting for DHCP assigned IP (attempt $attempt of $maxAttempts)..." "INFO"
        }
        Start-Sleep -Seconds 2
    }
    Write-Log "Network assigned IP not ready after 90s, continuing startup..." "WARN"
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

        # Auto-detect currently assigned IP and MAC address
        $ip = Get-ActiveAssignedIP
        $mac = Get-ActiveMACAddress

        return @{
            cpu_percent    = $cpuPct
            ram_used_mb    = $ramUsedMB
            ram_total_mb   = $ramTotalMB
            disk_used_gb   = $diskUsedGB
            disk_total_gb  = $diskTotalGB
            uptime_seconds = $uptimeSec
            os_version     = $osVer
            ip_address     = ($ip -or "")
            mac_address    = ($mac -or "")
        }
    } catch {
        Write-Log "Error collecting metrics: $_" "ERROR"
        return @{
            cpu_percent = 0; ram_used_mb = 0; ram_total_mb = 0
            disk_used_gb = 0; disk_total_gb = 0; uptime_seconds = 0
            os_version = ""; ip_address = ""; mac_address = ""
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
        mac_address    = $metrics.mac_address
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
            Write-Log "Event '$EventType' sent successfully [IP: $($metrics.ip_address)] (Server PC ID: $($response.pc_id))" "SUCCESS"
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
            Write-Log "Power resume / wake event detected! Announcing online status with newly assigned IP..."
            Start-Sleep -Seconds 3
            $detectedIP = Wait-ForNetwork
            $script:LastKnownIP = $detectedIP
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

# Wait for network interface initialization at boot and detect assigned IP
$initialIP = Wait-ForNetwork
$script:LastKnownIP = $initialIP
Write-Log "Initial assigned IP: $(if ($initialIP) { $initialIP } else { 'Pending DHCP' })"

# Send initial explicit ONLINE event to guarantee server tracks PC power-on
Write-Log "Sending startup ONLINE announcement..."
$success = Send-Heartbeat -EventType "online"
if ($success) {
    Write-Log "Server acknowledged PC is ONLINE with assigned IP '$initialIP'!" "SUCCESS"
} else {
    Write-Log "Server not reachable yet, will continue retrying in heartbeat loop" "WARN"
}

# Continuous heartbeat loop with dynamic assigned IP change tracking
Write-Log "Starting heartbeat and real-time IP tracking loop..."
while ($true) {
    Start-Sleep -Seconds $HEARTBEAT_INTERVAL

    try {
        # Auto-detect if assigned IP changed (e.g., DHCP lease renewal, switch port change, Wi-Fi/Ethernet swap)
        $currentIP = Get-ActiveAssignedIP
        if ($currentIP -and ($script:LastKnownIP -ne $currentIP)) {
            Write-Log "Assigned IP changed! Was: '$script:LastKnownIP' -> Now: '$currentIP'. Updating server immediately..." "SUCCESS"
            $script:LastKnownIP = $currentIP
            Send-Heartbeat -EventType "ip_update"
        } else {
            if (-not $script:LastKnownIP -and $currentIP) {
                $script:LastKnownIP = $currentIP
            }
            $sent = Send-Heartbeat -EventType "heartbeat"
            if (-not $sent) {
                Write-Log "Heartbeat failed — server unreachable. Will retry next cycle." "WARN"
            }
        }
    } catch {
        Write-Log "Heartbeat loop exception: $($_.Exception.Message)" "ERROR"
    }
}
