// The profile fields of a user (first name, last name, email, department,
// desk property), shared by the own profile page and the admin user edit,
// and the change log (user_profile_changes). Each function takes the
// caller's transaction connection, so a failed log fails the update.
const crypto = require("crypto");
const userModels = require("../models/users/userModels");
const profileChangeModels = require("../models/users/profileChangeModels");
const { clientIp } = require("./sessions");

// The users columns of a validated body; a field left out stays as it is.
function profileColumns(body, current) {
  const update = {};
  if (body.firstName !== undefined) update.first_name = body.firstName;
  if (body.lastName !== undefined) update.last_name = body.lastName || null;
  if (body.email !== undefined) update.email = body.email || null;
  if (body.departmentId !== undefined) update.department_id = body.departmentId;
  if (body.deskPropertyCode !== undefined && body.deskPropertyCode !== current.desk_property_code) update.desk_property_code = body.deskPropertyCode;
  return update;
}

// Logged columns; label(row): the readable snapshot of a coded value.
const LOGGED = [
  { field: "first_name" },
  { field: "last_name" },
  { field: "email" },
  { field: "department_id", label: (r) => r.department_name },
  { field: "desk_property_code", label: (r) => `${r.desk_property_code} — ${r.desk_property_name}` },
];

// A value as the log stores it; empty and NULL are the same (no value).
const stored = (v) => (v === null || v === undefined || v === "" ? null : String(v));

// The rows for what differs between two users rows (getUserByIdDB).
function changedFields(before, after) {
  return LOGGED.filter(({ field }) => stored(before[field]) !== stored(after[field])).map(({ field, label }) => ({
    field_name: field,
    old_value: stored(before[field]),
    new_value: stored(after[field]),
    old_label: label && stored(before[field]) !== null ? label(before) : null,
    new_label: label && stored(after[field]) !== null ? label(after) : null,
  }));
}

const logContext = (req, { userId, actorId, source }) => ({ change_group: crypto.randomUUID(), user_id: userId, changed_by: actorId, source, ip_address: clientIp(req) });

// One row per field that really changed, none when nothing did. `before`:
// the users row read before the update; the stored row is read again here,
// so the comparison is on what the database holds.
async function logProfileChanges(conn, req, { before, actorId, source }) {
  const userId = before.user_id;
  const after = await userModels.getUserByIdDB(userId, conn);
  const context = logContext(req, { userId, actorId, source });
  await profileChangeModels.insertProfileChangesDB(changedFields(before, after).map((row) => ({ ...context, ...row })), conn);
}

// A password change or reset: the fact only, never a password or a hash.
async function logPasswordChange(conn, req, { userId, actorId, source }) {
  await profileChangeModels.insertProfileChangesDB([{ ...logContext(req, { userId, actorId, source }), field_name: "password" }], conn);
}

module.exports = { profileColumns, logProfileChanges, logPasswordChange };
