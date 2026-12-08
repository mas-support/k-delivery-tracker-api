// The message of an announcement: one email, From and To the system address,
// every recipient in BCC. The BCC list is in the envelope too: the envelope is
// given explicitly, so nodemailer would not add them itself. The Bcc header is
// never sent (nodemailer drops it when composing).
const config = require("../config/env");
const announcementModels = require("../models/admin/announcementModels");
const { esc } = require("./thaiText");

const APP_NAME = "K Delivery Tracker";
const TRIGGER = "ANNOUNCEMENT";

// SMTP_USER; MAIL_FROM when the account is not an address (a relay without
// authentication). The start-up check needs one of them while mail is on.
function systemAddress() {
  const user = config.mail.smtp.user;
  return (config.EMAIL_RE.test(user) ? user : config.mail.from) || null;
}

function content({ subject, body }) {
  const text = `${body}\n\n— อีเมลนี้ส่งจากระบบ ${APP_NAME}`;
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"></head>
<body style="font-family:Sarabun,Tahoma,sans-serif;font-size:15px;color:#111;line-height:1.6">
<p>${esc(body).replace(/\r?\n/g, "<br>")}</p>
<p style="color:#666;font-size:12px;border-top:1px solid #ddd;padding-top:8px">อีเมลนี้ส่งจากระบบ ${APP_NAME}</p>
</body></html>`;
  return { subject, text, html };
}

// The nodemailer message of an outbox row.
async function buildMessage(row) {
  const announcement = await announcementModels.getAnnouncementByEmailDB(row.email_id);
  if (!announcement) throw new Error("The announcement is no longer available");
  const system = systemAddress();
  if (!system) throw new Error("No system address (SMTP_USER or MAIL_FROM)");
  const bcc = row.bcc_emails.split(", ");
  return {
    from: { name: APP_NAME, address: system },
    to: system,
    bcc,
    ...content(announcement),
    envelope: { from: system, to: [...new Set([system, ...bcc])] },
  };
}

module.exports = { TRIGGER, APP_NAME, systemAddress, content, buildMessage };
