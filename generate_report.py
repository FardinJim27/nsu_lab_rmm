import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
import matplotlib.pyplot as plt

# --- 1. Generate Infographic (Matplotlib) ---
img_path = "system_status_infographic.png"
labels = ['Online', 'Offline', 'High CPU', 'High RAM', 'Disk Full']
sizes = [62, 12, 5, 8, 3]
colors = ['#28a745', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1']

fig, ax = plt.subplots(figsize=(6, 4))
ax.pie(sizes, labels=labels, colors=colors, autopct='%1.1f%%', startangle=140, textprops={'fontsize': 10})
ax.axis('equal')  # Equal aspect ratio ensures that pie is drawn as a circle.
plt.title('Lab RMM PC Status Overview', pad=20, fontsize=14, fontweight='bold')
plt.savefig(img_path, bbox_inches='tight', dpi=300)
plt.close()

# --- 2. Generate DOCX Report ---
doc = Document()

# Define styles
title_style = doc.styles['Title']
title_font = title_style.font
title_font.name = 'Arial'
title_font.size = Pt(24)
title_font.color.rgb = RGBColor(0x00, 0x47, 0xAB)

heading_style = doc.styles['Heading 1']
heading_font = heading_style.font
heading_font.name = 'Arial'
heading_font.size = Pt(16)
heading_font.color.rgb = RGBColor(0x33, 0x33, 0x33)

# Title
title = doc.add_paragraph('Lab RMM Project Report', style='Title')
title.alignment = WD_ALIGN_PARAGRAPH.CENTER

# Subtitle / Date
subtitle = doc.add_paragraph('Automated Remote Monitoring and Management System')
subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph('\n')

# Executive Summary
doc.add_heading('Executive Summary', level=1)
doc.add_paragraph(
    "The Lab RMM (Remote Monitoring and Management) project is a comprehensive solution designed to monitor "
    "and manage a fleet of computers across multiple laboratory rooms. The system provides real-time telemetry, "
    "alerting, and diagnostic tools to ensure high availability and optimal performance of all lab workstations."
)

# Key Features
doc.add_heading('Key Features & Architecture', level=1)
features = [
    "Real-time Telemetry: Tracks CPU, RAM, Disk usage, and system uptime.",
    "Automated Alerting: Built-in notification system via Email and SMS for critical events (offline, high resource usage).",
    "Smart Discovery: Automatically detects lab rooms based on subnet IP addresses.",
    "Background Agent: Silent PowerShell agent running as a Windows Scheduled Task (NT AUTHORITY\SYSTEM).",
    "Modern Dashboard: Web-based UI built with HTML, CSS, and Vanilla JavaScript, offering a seamless and responsive experience."
]
for feature in features:
    doc.add_paragraph(feature, style='List Bullet')

# Infographic
doc.add_heading('System Status Overview', level=1)
doc.add_paragraph("The following chart represents a simulated overview of PC statuses across the managed network:")
pic_para = doc.add_paragraph()
pic_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
pic_para.add_run().add_picture(img_path, width=Inches(5.0))

# Technical Implementation
doc.add_heading('Technical Implementation', level=1)
doc.add_paragraph(
    "The backend is powered by a robust Node.js server using Express.js and WebSockets for real-time data broadcasting. "
    "A custom, file-backed JSON data store (db.js) handles data persistence efficiently without requiring heavy external dependencies. "
    "Security features include session-based authentication and restricted API endpoints."
)

# Future Enhancements
doc.add_heading('Future Enhancements', level=1)
enhancements = [
    "Integration with Active Directory for seamless user mapping.",
    "Remote command execution (e.g., wake-on-LAN, remote reboot).",
    "Historical data analytics and reporting dashboard."
]
for item in enhancements:
    doc.add_paragraph(item, style='List Bullet')

# Conclusion
doc.add_heading('Conclusion', level=1)
doc.add_paragraph(
    "Lab RMM successfully bridges the gap between infrastructure visibility and proactive IT management. "
    "By leveraging a lightweight agent and a responsive web dashboard, administrators can now rapidly respond to "
    "issues before they impact laboratory users."
)

# Save the document
doc.save("Lab_RMM_Project_Report.docx")

# Clean up infographic
if os.path.exists(img_path):
    os.remove(img_path)

print("Report generated successfully: Lab_RMM_Project_Report.docx")
