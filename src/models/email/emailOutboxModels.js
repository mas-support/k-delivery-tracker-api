const { query, queryOne } = require("../query");

// email_outbox (main database) and the lookups for shipment email recipients.

// Active users at the destination desk in the receiver's department with an
// email: { email, display_name }.
async function getDepartmentRecipientsDB(propertyCode, departmentId, conn) {
  return query(
    `SELECT email, TRIM(CONCAT(first_name, ' ', COALESCE(last_name, ''))) AS display_name FROM users
      WHERE is_active = 1 AND desk_property_code = ? AND department_id = ? AND email IS NOT NULL AND TRIM(email) <> ''
      ORDER BY user_id`,
    [propertyCode, departmentId],
    conn
  );
}

async function getPropertyDefaultEmailDB(propertyCode, conn) {
  const row = await queryOne("SELECT default_email FROM properties WHERE property_code = ? LIMIT 1", [propertyCode], conn);
  return row ? row.default_email : null;
}

const COLUMNS = ["shipment_id", "trigger_event", "from_name", "from_email", "reply_to", "to_emails", "cc_emails", "bcc_emails", "subject", "status", "last_error", "created_by"];

async function insertEmailDB(row, conn) {
  const r = await query(`INSERT INTO email_outbox (${COLUMNS.join(", ")}) VALUES (?)`, [COLUMNS.map((c) => (row[c] === undefined ? null : row[c]))], conn);
  return r.insertId;
}

async function getEmailDB(emailId, conn) {
  return queryOne("SELECT * FROM email_outbox WHERE email_id = ? LIMIT 1", [emailId], conn);
}

// Takes a row for one send attempt: PENDING / FAILED with attempts under
// `maxAttempts`; counts the attempt. `force` (resend from settings) takes any
// row that is not SENT and starts its count again. Returns true when taken,
// so two senders never send the same attempt.
async function claimEmailDB(emailId, { maxAttempts, force = false }, conn) {
  const r = force
    ? await query("UPDATE email_outbox SET status = 'PENDING', attempts = 1, last_error = NULL WHERE email_id = ? AND status <> 'SENT'", [emailId], conn)
    : await query("UPDATE email_outbox SET attempts = attempts + 1 WHERE email_id = ? AND status IN ('PENDING','FAILED') AND attempts < ?", [emailId, maxAttempts], conn);
  return r.affectedRows === 1;
}

async function finishEmailDB(emailId, { status, error = null }, conn) {
  return query(
    `UPDATE email_outbox SET status = ?, last_error = ?, sent_at = ${status === "SENT" ? "NOW()" : "sent_at"} WHERE email_id = ?`,
    [status, error ? String(error).slice(0, 1000) : null, emailId],
    conn
  );
}

// Rows the retry job sends: not sent yet, under the cap, older than a
// minute (newer ones are being sent right after their ship request).
async function getDueEmailIdsDB(maxAttempts, limit, conn) {
  return (
    await query(
      `SELECT email_id FROM email_outbox
        WHERE status IN ('PENDING','FAILED') AND attempts < ? AND created_at < NOW() - INTERVAL 1 MINUTE
        ORDER BY email_id LIMIT ?`,
      [maxAttempts, limit],
      conn
    )
  ).map((r) => r.email_id);
}

async function getShipmentEmailsDB(shipmentId, conn) {
  return query("SELECT * FROM email_outbox WHERE shipment_id = ? ORDER BY email_id", [shipmentId], conn);
}

// Settings list: newest first, with the shipment number and the sender's name.
async function getRecentEmailsDB({ status, limit }, conn) {
  return query(
    `SELECT o.*, s.tracking_no, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS created_by_name
       FROM email_outbox o
       LEFT JOIN shipments s ON s.shipment_id = o.shipment_id
       LEFT JOIN users u ON u.user_id = o.created_by
      ${status ? "WHERE o.status = ?" : ""}
      ORDER BY o.email_id DESC LIMIT ?`,
    status ? [status, limit] : [limit],
    conn
  );
}

module.exports = {
  getDepartmentRecipientsDB,
  getPropertyDefaultEmailDB,
  insertEmailDB,
  getEmailDB,
  claimEmailDB,
  finishEmailDB,
  getDueEmailIdsDB,
  getShipmentEmailsDB,
  getRecentEmailsDB,
};
