# Lab RMM Dashboard

A full-stack **Remote Monitoring & Management** system for Computer Labs — monitor 650+ PCs in real-time from a single web dashboard.

## 🚀 Quick Start

### 1. Prerequisites
- [Node.js LTS](https://nodejs.org/) (v18+)
- Windows (for agents) or Linux/Mac (for server)

### 2. Install & Start Server
```powershell
cd server
npm install
node server.js
```

Open **http://localhost:3000** in your browser.

### 3. Configure Email Alerts
Edit `server/.env`:
```env
EMAIL_ENABLED=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password   # Gmail App Password
EMAIL_FROM=Lab RMM <alerts@lab.local>
EMAIL_TO=admin@yourschool.com
```

### 4. Deploy Agents to Lab PCs

**Edit the agent:** Open `agent/agent.ps1` and update:
```powershell
$SERVER_URL = "http://YOUR-SERVER-IP:3000"  # ← Your server IP
$LAB_ROOM   = "Lab-A"                       # ← Lab room name
$SERIES     = "Dell-OptiPlex"               # ← PC hardware series
```

**Install on each PC** (run as Administrator):
```powershell
# Copy agent to the PC
Copy-Item agent.ps1 C:\RMM\agent.ps1

# Install as scheduled task (auto-starts with Windows)
schtasks /create /tn "LabRMMAgent" /tr "powershell -NonInteractive -WindowStyle Hidden -File C:\RMM\agent.ps1" /sc onstart /ru SYSTEM /f

# Start it immediately
schtasks /run /tn "LabRMMAgent"
```

**For 650 PCs:** Deploy via Group Policy (GPO) or your existing imaging/deployment tool.

---

## 📋 Features

| Feature | Description |
|---|---|
| 🖥️ **Live Dashboard** | Real-time grid of all PCs with status indicators |
| 📊 **Metrics** | CPU%, RAM, Disk per PC, updated live via WebSocket |
| 🔔 **Email Alerts** | Instant email when PC shuts down, restarts, or goes offline |
| 🔍 **Search & Filter** | Filter by room, series, status, or PC name |
| 📱 **Mobile Friendly** | Responsive dashboard works on phones and tablets |
| 📈 **Alert History** | Full log of all events with acknowledge workflow |
| ⚙️ **Admin Settings** | Configure SMTP, thresholds, and alerts from the UI |

## 🏗️ Architecture

```
Browser (Dashboard) ←→ WebSocket ←→ Node.js Server ←→ SQLite DB
                                           ↑
                    PowerShell Agent (each PC) — HTTP POST every 30s
```

## 📁 File Structure

```
pulseway/
├── index.html           ← Entry point (redirects to dashboard)
├── dashboard/           ← Web dashboard (HTML/CSS/JS)
│   ├── index.html       ← Main PC grid view
│   ├── alerts.html      ← Alert history
│   ├── settings.html    ← Admin configuration
│   ├── login.html       ← Admin login
│   ├── css/main.css     ← Design system
│   └── js/              ← App logic, grid, charts, notifications
├── server/              ← Node.js backend
│   ├── server.js        ← Express + WebSocket server
│   ├── db.js            ← SQLite database layer
│   ├── notifier.js      ← Email + SMS alerts
│   ├── .env             ← Configuration (edit this!)
│   └── package.json     ← Dependencies
└── agent/
    └── agent.ps1        ← PowerShell agent (deploy to each PC)
```

## 🔐 Default Admin Login

- **Username:** `admin`
- **Password:** `admin123`

> Change in `server/.env`: `ADMIN_USERNAME` and `ADMIN_PASSWORD`

## 🌐 API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/heartbeat` | Agent check-in (from PCs) |
| `GET`  | `/api/pcs` | List all PCs (paginated) |
| `GET`  | `/api/pcs/:id` | Single PC with events |
| `GET`  | `/api/alerts` | Alert history |
| `GET`  | `/api/summary` | Status counts |
| `POST` | `/api/login` | Admin login |
| `GET/POST` | `/api/settings` | Read/write settings |

## ⚙️ Environment Variables

See `server/.env.example` for all options.

## 📧 Gmail Setup

1. Enable 2FA on your Google account
2. Go to [App Passwords](https://myaccount.google.com/apppasswords)
3. Create an app password for "Mail"
4. Use that password as `SMTP_PASS` in `.env`
