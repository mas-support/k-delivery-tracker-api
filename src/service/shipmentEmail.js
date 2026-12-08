// Shipment email "แจ้งส่งพัสดุ": one email_outbox row per transition to
// SHIPPED, written inside the ship transaction (enqueue), sent after commit
// (sendSoon) and retried by the "email" job every 5 minutes (sendDue, at most
// MAX_ATTEMPTS). Shipping never waits for or fails because of email.
//
// Recipients: the shipment's saved list (service/shipmentRecipients.js), copied
// into the row when it is written. Shipping needs an address in To (400
// EMAIL_TO_REQUIRED; every ship path comes through enqueue); any other email
// without one -> SKIPPED "no recipient".
// From = the user who shipped ("Full Name <their email>", Reply-To the same);
// without an email: MAIL_FROM, then SMTP_USER, shown as "<user's name> (K Delivery Tracker)",
// and the ship result carries a SENDER_NO_EMAIL warning.
// MAIL_ENABLED=false -> the row is still written, as SKIPPED "mail disabled".
const config = require("../config/env");
const outbox = require("../models/email/emailOutboxModels");
const shipmentModels = require("../models/shipments/shipmentModels");
const mail = require("./mail");
const recipients = require("./shipmentRecipients");
const announcementEmail = require("./announcementEmail");
const views = require("./shipmentViews");
const { thaiDate, qty, esc, itemRemark, politeName } = require("./thaiText");
// The item table has the printed document's columns (one mapping).
const { COLUMNS, itemRow } = require("./shipmentDocument");
const { fullName } = require("./shipmentRules");

const APP_NAME = "K Delivery Tracker";
const MAX_ATTEMPTS = 3;
const BATCH = 50;

const validAddress = (a) => config.EMAIL_RE.test(a);

// { fromName, fromEmail, replyTo, ownEmail } for the acting user.
function resolveSender(user) {
  const name = fullName(user);
  const own = String(user.email || "").trim();
  if (own && validAddress(own)) return { fromName: name, fromEmail: own, replyTo: own, ownEmail: true };
  const fallback = config.mail.from || (validAddress(config.mail.smtp.user) ? config.mail.smtp.user : "");
  return { fromName: `${name} (${APP_NAME})`, fromEmail: fallback || null, replyTo: null, ownEmail: false };
}

// trigger_event -> subject prefix. SHIPPED: shipped; UPDATED: edited (or
// split) after shipping, the user chose to tell the receivers; CANCELLED:
// cancelled after shipping.
const PREFIX = { SHIPPED: "", UPDATED: "[แก้ไข] ", CANCELLED: "[ยกเลิก] " };
const subjectOf = (s, trigger = "SHIPPED") => `${PREFIX[trigger]}แจ้งส่งพัสดุ ${s.tracking_no} จาก ${s.origin_property_code} ถึง ${s.dest_property_code}`;

// Writes the outbox row of a shipment email inside the caller's transaction
// (`conn`): SHIPPED (the ship transaction), UPDATED or CANCELLED. Recipients
// come from the saved list. Returns { emailId, status, warnings }.
async function enqueue(conn, shipmentId, user, { trigger = "SHIPPED" } = {}) {
  const s = await shipmentModels.getShipmentDB(shipmentId, conn);
  const { to, cc } = await recipients.recipientsForEmail(conn, s);
  if (trigger === "SHIPPED" && !to.length) throw recipients.toRequired();
  const sender = resolveSender(user);
  let status = "PENDING";
  let error = null;
  if (!to.length) [status, error] = ["SKIPPED", "no recipient"];
  else if (!config.mail.enabled) [status, error] = ["SKIPPED", "mail disabled"];
  const emailId = await outbox.insertEmailDB(
    {
      shipment_id: shipmentId, trigger_event: trigger, from_name: sender.fromName.slice(0, 150), from_email: sender.fromEmail, reply_to: sender.replyTo,
      to_emails: to.join(", ") || null, cc_emails: cc.join(", ") || null, subject: subjectOf(s, trigger).slice(0, 300), status, last_error: error, created_by: user.user_id,
    },
    conn
  );
  const warnings = [];
  if (!sender.ownEmail) warnings.push({ code: "SENDER_NO_EMAIL", message: "Your account has no email address; the shipment email was sent from the system address" });
  if (error === "no recipient") warnings.push({ code: "EMAIL_NO_RECIPIENT", message: "No email recipient at the destination; no shipment email was sent" });
  return { emailId, status, warnings };
}

// ---- content -----------------------------------------------------------------------

// The banner on a test email (settings → ส่งอีเมลทดสอบ).
const TEST_PREFIX = "[ทดสอบ] ";
const TEST_BANNER = "อีเมลทดสอบจากระบบ K Delivery Tracker — ข้อมูลพัสดุด้านล่างเป็นตัวอย่าง ไม่ใช่การส่งพัสดุจริง";

const UPDATED_LINE = "มีการแก้ไขรายละเอียด — ข้อมูลด้านล่างเป็นฉบับล่าสุด";

// { subject, text, html } from the shipment detail and the outbox row
// (row.trigger_event picks the variant). test: the sample of the settings
// screen (subject prefix and a banner).
function content(d, row, { test = false } = {}) {
  const trigger = row.trigger_event || "SHIPPED";
  const cancelled = trigger === "CANCELLED";
  const dept = d.receiverDepartment ? ` ${d.receiverDepartment.name}` : "";
  // " จำนวน N กล่อง", or nothing when the box count was not entered.
  const boxes = d.boxCount == null ? "" : ` จำนวน ${d.boxCount} กล่อง`;
  const due = d.dueDate && !cancelled ? ` คาดว่าจะถึงภายในวันที่ ${thaiDate(d.dueDate)}` : "";
  const link = `${config.mail.appPublicUrl}/track/${d.id}`;
  // "คุณสมชาย KASEMKIJ" / "คุณประเสริฐ KANTARY HILL" (an empty name is left out).
  const withName = (name, place) => [politeName(name), place].filter(Boolean).join(" ");
  const from = withName(d.senderName, d.origin.name);
  const to = withName(d.receiverName, d.dest.name);
  const intro = cancelled
    ? `ทาง ${d.origin.name} ได้ยกเลิกการส่งพัสดุหมายเลข Tracking: ${d.trackingNo}${boxes} ไปยัง ${d.dest.name} เหตุผล: ${d.cancelReason || "-"} โดยรายการในพัสดุมีดังนี้`
    : `ทาง ${from} ได้ทำการส่งพัสดุ${boxes ? boxes.slice(1) : ""} ไปยัง ${to} หมายเลข Tracking: ${d.trackingNo}${due} โดยมีรายละเอียดในพัสดุดังนี้`;
  const outro = cancelled
    ? `รายละเอียดดูได้ที่เว็บ ${link}`
    : `หากต้องการติดตามและรับพัสดุ หรือพิมพ์ใบสำคัญส่งของและเอกสาร สามารถเข้าไปยังเว็บ ${link}`;
  const signer = row.from_name || "";
  const signEmail = row.reply_to || "";

  const text = [
    ...(test ? [TEST_BANNER, ""] : []),
    `เรียน ${d.dest.name}${dept}`,
    "",
    ...(trigger === "UPDATED" ? [UPDATED_LINE, ""] : []),
    intro,
    "",
    ...d.items.map((it, i) => `${i + 1}. ${it.itemName} — ${qty(it.quantity)} ${it.unit}${itemRemark(it) ? ` (${itemRemark(it)})` : ""}`),
    ...(d.note ? ["", `หมายเหตุ: ${d.note}`] : []),
    "",
    outro,
    "",
    "ขอแสดงความนับถือ",
    signer,
    ...(signEmail ? [signEmail] : []),
    "",
    `— อีเมลนี้ส่งจากระบบ ${APP_NAME}`,
  ].join("\n");

  const td = 'style="border:1px solid #999;padding:6px 8px;vertical-align:top"';
  const th = 'style="border:1px solid #999;padding:6px 8px;background:#f0f0f0;text-align:left"';
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"></head>
<body style="font-family:Sarabun,Tahoma,sans-serif;font-size:15px;color:#111;line-height:1.6">
${test ? `<p style="background:#fff4d6;border:1px solid #e0b84a;padding:8px 12px">${esc(TEST_BANNER)}</p>` : ""}
<p>เรียน ${esc(d.dest.name)}${esc(dept)}</p>
${trigger === "UPDATED" ? `<p style="background:#eef6ff;border:1px solid #9cc3ea;padding:8px 12px"><b>${esc(UPDATED_LINE)}</b></p>` : ""}
${
  cancelled
    ? `<p style="color:#b42318">ทาง ${esc(d.origin.name)} ได้<b>ยกเลิก</b>การส่งพัสดุหมายเลข Tracking: <b>${esc(d.trackingNo)}</b>${boxes} ไปยัง ${esc(d.dest.name)} เหตุผล: ${esc(d.cancelReason || "-")} โดยรายการในพัสดุมีดังนี้</p>`
    : `<p>ทาง ${esc(from)} ได้ทำการส่งพัสดุ${boxes ? boxes.slice(1) : ""} ไปยัง ${esc(to)} หมายเลข Tracking: <b>${esc(d.trackingNo)}</b>${esc(due)} โดยมีรายละเอียดในพัสดุดังนี้</p>`
}
<table style="border-collapse:collapse;margin:8px 0">
<thead><tr>${COLUMNS.map(([, label]) => `<th ${th}>${label}</th>`).join("")}</tr></thead>
<tbody>
${d.items.map((it, i) => itemRow(d, it, i + 1)).map((r) => `<tr>${COLUMNS.map(([key]) => `<td ${td}>${esc(r[key])}</td>`).join("")}</tr>`).join("\n")}
</tbody></table>
${d.note ? `<p>หมายเหตุ: ${esc(d.note)}</p>` : ""}
<p>${cancelled ? `รายละเอียดดูได้ที่เว็บ <a href="${esc(link)}">${esc(link)}</a>` : `หากต้องการติดตามและรับพัสดุ หรือพิมพ์ใบสำคัญส่งของและเอกสาร สามารถเข้าไปยังเว็บ <a href="${esc(link)}">${esc(link)}</a>`}</p>
<p>ขอแสดงความนับถือ<br>${esc(signer)}${signEmail ? `<br>${esc(signEmail)}` : ""}</p>
<p style="color:#666;font-size:12px;border-top:1px solid #ddd;padding-top:8px">อีเมลนี้ส่งจากระบบ ${APP_NAME}</p>
</body></html>`;

  return { subject: (test ? TEST_PREFIX : "") + row.subject, text, html };
}

// ---- sending -------------------------------------------------------------------------

// The envelope sender: the authenticating account when it is an address (so
// bounces and SPF go to the system mailbox), else MAIL_FROM, else From.
function envelopeFrom(row) {
  if (validAddress(config.mail.smtp.user)) return config.mail.smtp.user;
  return config.mail.from || row.from_email;
}

// The nodemailer message for a shipment detail and an outbox row (or the
// same fields of a test). No attachment: the email links to the shipment,
// where the document is printed.
function buildMessage(d, row, { test = false } = {}) {
  const { subject, text, html } = content(d, row, { test });
  const to = row.to_emails.split(", ");
  const cc = row.cc_emails ? row.cc_emails.split(", ") : [];
  return {
    from: { name: row.from_name || "", address: row.from_email },
    replyTo: row.reply_to || undefined,
    to,
    cc: cc.length ? cc : undefined,
    subject,
    text,
    html,
    envelope: { from: envelopeFrom(row), to: [...to, ...cc] },
  };
}

// One attempt for one row. force: resend from settings (any unsent row, the
// count starts again). Returns the row afterwards (or null when not taken).
async function send(emailId, { force = false } = {}) {
  const row = await outbox.getEmailDB(emailId);
  if (!row) return null;
  if (!config.mail.enabled) {
    if (row.status !== "SENT") await outbox.finishEmailDB(emailId, { status: "SKIPPED", error: "mail disabled" });
    return outbox.getEmailDB(emailId);
  }
  const announcement = row.trigger_event === announcementEmail.TRIGGER;
  // An announcement's To is the system address, read when it is sent.
  if (!row.to_emails && !announcement) {
    await outbox.finishEmailDB(emailId, { status: "SKIPPED", error: "no recipient" });
    return outbox.getEmailDB(emailId);
  }
  if (!(await outbox.claimEmailDB(emailId, { maxAttempts: MAX_ATTEMPTS, force }))) return null;
  try {
    if (announcement) await mail.sendMail(await announcementEmail.buildMessage(row));
    else {
      const d = row.shipment_id ? await views.detail(null, row.shipment_id, () => ({})) : null;
      if (!d || !d.trackingNo) throw new Error("The shipment is no longer available");
      await mail.sendMail(buildMessage(d, row));
    }
    await outbox.finishEmailDB(emailId, { status: "SENT" });
  } catch (err) {
    console.error(`Shipment email ${emailId} failed:`, err.message);
    await outbox.finishEmailDB(emailId, { status: "FAILED", error: err.message || String(err) });
  }
  return outbox.getEmailDB(emailId);
}

// A sample shipment (never stored) for the test email: the real template.
function sampleShipment(user, desk) {
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const due = new Date(Date.now() + 7 * 3600 * 1000 + 2 * 86400000).toISOString().slice(0, 10);
  return {
    id: 0, trackingNo: "TEST-00000-00", status: "SHIPPED", boxCount: 2, dueDate: due, shippedAt: `${today} 09:00:00`,
    origin: desk, dest: { code: "TEST", name: "ที่ทำการปลายทาง (ตัวอย่าง)" }, receiverDepartment: { name: "แผนกตัวอย่าง" },
    senderName: fullName(user), receiverName: "ผู้รับตัวอย่าง", note: "อีเมลทดสอบ ไม่มีการส่งพัสดุจริง",
    items: [
      { itemName: "ผ้าม่านห้องพัก (ตัวอย่าง)", quantity: 20.5, unit: "หลา", usageLocation: "ห้องพักชั้น 8", note: "สีครีม" },
      { itemName: "แจกัน (ตัวอย่าง)", quantity: 2, unit: "ใบ", usageLocation: null, note: null },
    ],
    splitFrom: null, splits: [],
  };
}

// Settings → ส่งอีเมลทดสอบ: the real template and sender rules with
// sample data, sent to `to` only. Writes nothing (no shipment, no outbox
// row). Returns the SMTP result; throws the SMTP error.
async function sendTest(user, to, desk) {
  const sender = resolveSender(user);
  const d = sampleShipment(user, desk);
  const row = {
    from_name: sender.fromName, from_email: sender.fromEmail, reply_to: sender.replyTo, to_emails: to, cc_emails: null,
    subject: `แจ้งส่งพัสดุ ${d.trackingNo} จาก ${d.origin.code} ถึง ${d.dest.code}`,
  };
  const info = await mail.sendMail(buildMessage(d, row, { test: true }));
  return {
    to, from: sender.fromEmail, ownEmail: sender.ownEmail, messageId: info.messageId || null, response: info.response || null,
    accepted: info.accepted || [], rejected: info.rejected || [],
  };
}

// Background sends not finished yet (settled() waits for them: shutdown, tests).
const inFlight = new Set();

// After the ship transaction commits: send in the background, never throwing.
function sendSoon(emailId) {
  if (!config.mail.enabled || !emailId) return;
  const p = new Promise((resolve) => setImmediate(resolve))
    .then(() => send(emailId))
    .catch((err) => console.error(`Shipment email ${emailId}:`, err.message))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
}

async function settled() {
  while (inFlight.size) await Promise.all([...inFlight]);
}

// The "email" job: unsent rows under the cap. Returns { tried, sent, failed }.
async function sendDue() {
  if (!config.mail.enabled) return { tried: 0, sent: 0, failed: 0, mailEnabled: false };
  const ids = await outbox.getDueEmailIdsDB(MAX_ATTEMPTS, BATCH);
  let sent = 0;
  let failed = 0;
  for (const id of ids) {
    const row = await send(id);
    if (row && row.status === "SENT") sent++;
    else if (row && row.status === "FAILED") failed++;
  }
  return { tried: ids.length, sent, failed };
}

module.exports = { APP_NAME, sendTest, resolveSender, enqueue, content, send, sendSoon, settled, sendDue };
