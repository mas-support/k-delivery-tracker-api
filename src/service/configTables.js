// Shared flow of the configuration tables (/api/master/<resource>): list,
// add, edit, deactivate, and hard delete only when nothing (main or archive
// database) refers to the row. Each table's control passes its definition:
//   SQL side (from its …Models.js): table, key, references
//   API side: entity, notFound, keyword, sortable, defaultSort,
//     parseId, unique, toRow, toDto, decorate?, afterWrite?
// The transactions belong to the controls; these steps take their connection.
const tableModels = require("../models/config/configTableModels");
const { parseListQuery, listMeta, validationFailed } = require("../validations/common");
const { notFound, conflict } = require("./appErrors");
const { keywordClause, where } = require("./sqlText");

const flag = (v) => (v === undefined ? undefined : v ? 1 : 0);

// Drops undefined values (fields not sent on a partial update).
function pick(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

async function loadRow(conn, def, id, opts) {
  const row = await tableModels.getRowDB(def, id, conn, opts);
  if (!row) throw notFound(def.notFound, `${def.entity.replace("_", " ")} not found`);
  return row;
}

// The API shape of one row (with its decorations, if the table has any).
async function loadDto(conn, def, id, opts) {
  const row = await loadRow(conn, def, id, opts);
  const [decorated] = def.decorate ? await def.decorate(conn, [row]) : [row];
  return def.toDto(decorated);
}

async function checkUnique(conn, def, value, exceptId) {
  if (!def.unique || value === undefined) return;
  if (await tableModels.findByColumnDB(def, def.unique.column, value, exceptId, conn)) {
    const message = def.unique.message || "This name already exists";
    throw conflict(def.unique.code || "NAME_TAKEN", message, { [def.unique.field]: message });
  }
}

// GET list: active only unless includeInactive; keyword over def.keyword.
async function listTable(def, rawQuery) {
  const { value: q, errors } = parseListQuery(rawQuery, { sortable: def.sortable, defaultSort: def.defaultSort });
  if (errors) throw validationFailed(errors);
  const w = where();
  if (!q.includeInactive) w.add("is_active = 1");
  if (q.keyword) {
    const k = keywordClause(def.keyword, q.keyword);
    w.add(k.sql, k.params);
  }
  const total = await tableModels.countRowsDB(def, w);
  let rows = await tableModels.getRowsDB(def, w, { sortColumn: q.sortColumn, order: q.order, limit: q.pageSize, offset: q.offset });
  if (def.decorate) rows = await def.decorate(null, rows);
  return { result: rows.map(def.toDto), meta: listMeta(q, total) };
}

async function createInTable(conn, req, def, body) {
  const row = def.toRow(body);
  if (row[def.key] !== undefined && (await tableModels.getRowDB(def, row[def.key], conn))) {
    throw conflict("CODE_TAKEN", "This code already exists", { code: "This code already exists" });
  }
  await checkUnique(conn, def, body[def.unique?.field]);
  const insertId = await tableModels.insertRowDB(def, row, conn);
  const id = row[def.key] !== undefined ? row[def.key] : insertId;
  if (def.afterWrite) await def.afterWrite(conn, id, body);
  const after = await loadDto(conn, def, id);
  return after;
}

// Partial update; codes cannot change.
async function updateInTable(conn, req, def, id, body) {
  await loadRow(conn, def, id, { forUpdate: true }); // lock, or 404
  await checkUnique(conn, def, body[def.unique?.field], id);
  const row = def.toRow(body);
  await tableModels.updateRowDB(def, id, row, conn);
  const newId = row[def.key] !== undefined ? row[def.key] : id;
  if (def.afterWrite) await def.afterWrite(conn, newId, body);
  const after = await loadDto(conn, def, newId);
  return after;
}

// 409 IN_USE with the reference counts.
async function deleteFromTable(conn, req, def, id) {
  await loadRow(conn, def, id, { forUpdate: true }); // lock, or 404
  const counts = await tableModels.countReferencesDB(def, id, conn);
  if (Object.keys(counts).length) {
    throw conflict("IN_USE", "This row is referenced and cannot be deleted; deactivate it instead", { references: counts });
  }
  await tableModels.deleteRowDB(def, id, conn);
  return { id, deleted: true };
}

module.exports = { flag, pick, listTable, createInTable, updateInTable, deleteFromTable };
