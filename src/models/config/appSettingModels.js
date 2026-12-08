const { query, queryOne } = require("../query");

// app_settings (key / value).

async function getSettingDB(key, conn) {
  const row = await queryOne("SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1", [key], conn);
  return row ? row.setting_value : undefined;
}

// A positive number, or `fallback` when missing or invalid.
async function getNumberSettingDB(key, fallback, conn) {
  const n = Number(await getSettingDB(key, conn));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function lockSettingDB(key, conn) {
  return queryOne("SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1 FOR UPDATE", [key], conn);
}

async function updateSettingDB(key, value, userId, conn) {
  return query("UPDATE app_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?", [value, userId, key], conn);
}

module.exports = { getSettingDB, getNumberSettingDB, lockSettingDB, updateSettingDB };
