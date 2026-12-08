const { query, queryOne } = require("../query");

// Generic statements for the configuration tables. `t` is a table
// definition from one of the …Models.js files (table, key, references);
// table and column names are constants from those files, never input.

async function countRowsDB(t, w) {
  const row = await queryOne(`SELECT COUNT(*) AS total FROM ${t.table} ${w.sql}`, w.params);
  return Number(row.total);
}

async function getRowsDB(t, w, { sortColumn, order, limit, offset }) {
  return query(
    `SELECT * FROM ${t.table} ${w.sql} ORDER BY ${sortColumn} ${order === "desc" ? "DESC" : "ASC"}, ${t.key} ASC LIMIT ? OFFSET ?`,
    [...w.params, limit, offset]
  );
}

async function getRowDB(t, id, conn, { forUpdate = false } = {}) {
  return queryOne(`SELECT * FROM ${t.table} WHERE ${t.key} = ? LIMIT 1${forUpdate ? " FOR UPDATE" : ""}`, [id], conn);
}

// A row (other than `exceptId`) whose `column` equals `value`.
async function findByColumnDB(t, column, value, exceptId, conn) {
  const sql = `SELECT ${t.key} FROM ${t.table} WHERE ${column} = ?${exceptId !== undefined ? ` AND ${t.key} <> ?` : ""} LIMIT 1`;
  return queryOne(sql, exceptId !== undefined ? [value, exceptId] : [value], conn);
}

const columnsOf = (row) => Object.keys(row).filter((c) => row[c] !== undefined);

async function insertRowDB(t, row, conn) {
  const cols = columnsOf(row);
  const r = await query(`INSERT INTO ${t.table} (${cols.join(", ")}) VALUES (?)`, [cols.map((c) => row[c])], conn);
  return r.insertId;
}

async function updateRowDB(t, id, row, conn) {
  const cols = columnsOf(row);
  if (!cols.length) return null;
  return query(`UPDATE ${t.table} SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE ${t.key} = ?`, [...cols.map((c) => row[c]), id], conn);
}

async function deleteRowDB(t, id, conn) {
  return query(`DELETE FROM ${t.table} WHERE ${t.key} = ?`, [id], conn);
}

// { label: count } of the references that are not zero (main and archive DB).
async function countReferencesDB(t, id, conn) {
  const counts = {};
  for (const [label, sql, times = 1] of t.references) {
    const row = await queryOne(sql, Array(times).fill(id), conn);
    const n = Number(row.n);
    if (n > 0) counts[label] = n;
  }
  return counts;
}

module.exports = { countRowsDB, getRowsDB, getRowDB, findByColumnDB, insertRowDB, updateRowDB, deleteRowDB, countReferencesDB };
