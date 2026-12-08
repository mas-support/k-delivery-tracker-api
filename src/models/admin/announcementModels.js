const { query, queryOne } = require("../query");

// email_announcements, and who an announcement can go to.

// Active users with an email, with what the picker filters on.
async function getUsersWithEmailDB(conn) {
  return query(
    `SELECT u.user_id, u.email, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS display_name,
            u.desk_property_code, p.property_name, u.department_id, d.department_name, u.role_code, r.role_name
       FROM users u
       LEFT JOIN properties p ON p.property_code = u.desk_property_code
       LEFT JOIN departments d ON d.department_id = u.department_id
       LEFT JOIN roles r ON r.role_code = u.role_code
      WHERE u.is_active = 1 AND u.email IS NOT NULL AND TRIM(u.email) <> ''
      ORDER BY u.first_name, u.last_name, u.user_id`,
    [],
    conn
  );
}

async function getPropertyEmailsDB(conn) {
  return query("SELECT property_code, property_name, default_email FROM properties WHERE is_active = 1 AND default_email IS NOT NULL AND TRIM(default_email) <> '' ORDER BY property_code", [], conn);
}

async function insertAnnouncementDB(row, conn) {
  const r = await query(
    "INSERT INTO email_announcements (subject, body, sent_by, sent_by_name, recipient_count, recipient_emails, email_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [row.subject, row.body, row.sent_by, row.sent_by_name, row.recipient_count, row.recipient_emails, row.email_id],
    conn
  );
  return r.insertId;
}

const STATUS_COLUMNS = "o.status AS email_status, o.attempts AS email_attempts, o.last_error AS email_error, o.sent_at AS email_sent_at";
const FROM = "FROM email_announcements a LEFT JOIN email_outbox o ON o.email_id = a.email_id";

async function countAnnouncementsDB(conn) {
  const row = await queryOne("SELECT COUNT(*) AS n FROM email_announcements", [], conn);
  return Number(row.n);
}

// The list leaves out the long columns; `sortColumn` comes from a whitelist.
async function getAnnouncementsDB({ sortColumn, order, limit, offset }, conn) {
  const dir = order === "asc" ? "ASC" : "DESC";
  return query(
    `SELECT a.announcement_id, a.subject, a.sent_by, a.sent_by_name, a.recipient_count, a.created_at, ${STATUS_COLUMNS} ${FROM}
      ORDER BY ${sortColumn} ${dir}, a.announcement_id ${dir} LIMIT ? OFFSET ?`,
    [limit, offset],
    conn
  );
}

async function getAnnouncementDB(id, conn) {
  return queryOne(`SELECT a.*, ${STATUS_COLUMNS} ${FROM} WHERE a.announcement_id = ? LIMIT 1`, [id], conn);
}

async function getAnnouncementByEmailDB(emailId, conn) {
  return queryOne("SELECT subject, body FROM email_announcements WHERE email_id = ? LIMIT 1", [emailId], conn);
}

module.exports = { getUsersWithEmailDB, getPropertyEmailsDB, insertAnnouncementDB, countAnnouncementsDB, getAnnouncementsDB, getAnnouncementDB, getAnnouncementByEmailDB };
