require('dotenv').config();
const nodemailer = require('nodemailer');
const db = require('./db');

async function testEmail() {
  const settings = db.getAllSettings();
  console.log('Testing with settings:', {
    host: settings.smtp_host,
    port: settings.smtp_port,
    user: settings.smtp_user,
    pass: settings.smtp_pass
  });

  const transporter = nodemailer.createTransport({
    host: settings.smtp_host,
    port: parseInt(settings.smtp_port || '587'),
    secure: false, // 587 uses starttls
    auth: {
      user: settings.smtp_user,
      pass: settings.smtp_pass,
    },
    tls: { rejectUnauthorized: false },
  });

  try {
    let info = await transporter.sendMail({
      from: settings.email_from,
      to: settings.email_to,
      subject: "Test Alert",
      text: "This is a test email.",
    });
    console.log("Message sent: %s", info.messageId);
  } catch (error) {
    console.error("Error occurred:");
    console.error(error.message);
  }
}

testEmail();
