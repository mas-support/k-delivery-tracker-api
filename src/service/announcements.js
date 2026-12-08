// "ประกาศทางอีเมล" (ADMIN only): who can be picked, and queueing one
// announcement through email_outbox. Sending, retries and MAIL_ENABLED are the
// outbox's own (service/shipmentEmail.js).
const config = require("../config/env");
const announcementModels = require("../models/admin/announcementModels");
const outbox = require("../models/email/emailOutboxModels");
const { getConnection } = require("../models/query");
const { splitAddresses } = require("./shipmentRecipients");
const { fullName } = require("./shipmentRules");
const shipmentEmail = require("./shipmentEmail");
const { TRIGGER, APP_NAME, systemAddress } = require("./announcementEmail");

const validAddress = (a) => config.EMAIL_RE.test(a);

function uniqueEmails(list) {
  const seen = new Set();
  return list.filter((r) => {
    const key = r.email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The picker's rows: users first, so an address shared with a property shows
// its user; each address once, ignoring case.
function buildCandidates(users, properties) {
  const people = users
    .map((u) => ({
      kind: "USER", email: u.email.trim(), name: u.display_name, propertyCode: u.desk_property_code, propertyName: u.property_name || null,
      departmentId: u.department_id, departmentName: u.department_name || null, roleCode: u.role_code, roleName: u.role_name || null,
    }))
    .filter((r) => validAddress(r.email));
  const shared = properties.flatMap((p) =>
    splitAddresses(p.default_email).filter(validAddress).map((email) => ({
      kind: "PROPERTY", email, name: p.property_name, propertyCode: p.property_code, propertyName: p.property_name, departmentId: null, departmentName: null, roleCode: null, roleName: null,
    }))
  );
  return uniqueEmails([...people, ...shared]);
}

async function candidates() {
  return buildCandidates(await announcementModels.getUsersWithEmailDB(), await announcementModels.getPropertyEmailsDB());
}

const uniqueRecipients = (list) => uniqueEmails(list.map((email) => ({ email: email.trim() }))).map((r) => r.email);

// One outbox row and its history row, in one transaction; sent after commit.
async function create(user, { subject, body, recipients }) {
  const list = uniqueRecipients(recipients);
  const system = systemAddress();
  const enabled = config.mail.enabled;
  const conn = await getConnection();
  let emailId;
  let announcementId;
  try {
    await conn.beginTransaction();
    emailId = await outbox.insertEmailDB(
      {
        shipment_id: null, trigger_event: TRIGGER, from_name: APP_NAME, from_email: system, to_emails: system, bcc_emails: list.join(", "), subject,
        status: enabled ? "PENDING" : "SKIPPED", last_error: enabled ? null : "mail disabled", created_by: user.user_id,
      },
      conn
    );
    announcementId = await announcementModels.insertAnnouncementDB(
      { subject, body, sent_by: user.user_id, sent_by_name: fullName(user), recipient_count: list.length, recipient_emails: list.join(", "), email_id: emailId },
      conn
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  if (enabled) shipmentEmail.sendSoon(emailId);
  return announcementId;
}

module.exports = { buildCandidates, candidates, create };
