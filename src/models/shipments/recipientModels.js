const { query } = require("../query");
const { keywordClause } = require("../../service/sqlText");

// shipment_email_recipients, and the users an address can be picked from.

const FULL_NAME = "TRIM(CONCAT(first_name, ' ', COALESCE(last_name, '')))";

// To first, each in its saved order.
async function getRecipientsDB(shipmentId, conn) {
  return query("SELECT * FROM shipment_email_recipients WHERE shipment_id = ? ORDER BY kind, sort_order, recipient_id", [shipmentId], conn);
}

async function deleteRecipientsDB(shipmentId, conn) {
  return query("DELETE FROM shipment_email_recipients WHERE shipment_id = ?", [shipmentId], conn);
}

// `rows`: { kind, email, display_name, user_id, sort_order }, already unique
// by lower-cased address. The collation also folds accents, so two such
// addresses can still meet on the unique key: the first one stays.
async function replaceRecipientsDB(shipmentId, rows, conn) {
  await deleteRecipientsDB(shipmentId, conn);
  if (!rows.length) return;
  await query(
    `INSERT INTO shipment_email_recipients (shipment_id, kind, email, display_name, user_id, sort_order) VALUES ?
     ON DUPLICATE KEY UPDATE recipient_id = recipient_id`,
    [rows.map((r) => [shipmentId, r.kind, r.email, r.display_name, r.user_id, r.sort_order])],
    conn
  );
}

// A split child starts with its parent's list.
async function copyRecipientsDB(fromShipmentId, toShipmentId, conn) {
  return query(
    `INSERT INTO shipment_email_recipients (shipment_id, kind, email, display_name, user_id, sort_order)
     SELECT ?, kind, email, display_name, user_id, sort_order FROM shipment_email_recipients WHERE shipment_id = ?`,
    [toShipmentId, fromShipmentId],
    conn
  );
}

// Active users with one of these addresses: { user_id, email, display_name }.
async function getActiveUsersByEmailDB(emails, conn) {
  if (!emails.length) return [];
  return query(`SELECT user_id, email, ${FULL_NAME} AS display_name FROM users WHERE is_active = 1 AND email IN (?) ORDER BY user_id`, [emails], conn);
}

// The form's typeahead: active users with an email, by name or email.
async function searchUsersWithEmailDB(keyword, limit, conn) {
  const k = keywordClause(["CONCAT(first_name, ' ', COALESCE(last_name, ''))", "email"], keyword);
  return query(
    `SELECT ${FULL_NAME} AS display_name, email FROM users
      WHERE is_active = 1 AND email IS NOT NULL AND TRIM(email) <> '' AND CHAR_LENGTH(email) <= 191 AND ${k.sql}
      ORDER BY first_name, last_name, user_id LIMIT ?`,
    [...k.params, limit],
    conn
  );
}

module.exports = { getRecipientsDB, deleteRecipientsDB, replaceRecipientsDB, copyRecipientsDB, getActiveUsersByEmailDB, searchUsersWithEmailDB };
