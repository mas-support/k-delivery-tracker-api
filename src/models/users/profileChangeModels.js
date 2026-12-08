const { query } = require("../query");

// user_profile_changes: the change log of a user's profile and password.

const COLUMNS = ["change_group", "user_id", "changed_by", "source", "field_name", "old_value", "new_value", "old_label", "new_label", "ip_address"];

// One INSERT for the rows of a save, on the transaction of the update.
async function insertProfileChangesDB(rows, conn) {
  if (!rows.length) return;
  await query(`INSERT INTO user_profile_changes (${COLUMNS.join(", ")}) VALUES ?`, [rows.map((r) => COLUMNS.map((c) => r[c] ?? null))], conn);
}

module.exports = { insertProfileChangesDB };
