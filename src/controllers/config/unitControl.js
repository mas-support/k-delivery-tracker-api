const { TABLE } = require("../../models/config/unitModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/configValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { flag, pick, listTable, createInTable, updateInTable, deleteFromTable } = require("../../service/configTables");

// /api/master/units. The name is the key and may be renamed.
const DEF = {
  ...TABLE,
  entity: "unit",
  notFound: "UNIT_NOT_FOUND",
  keyword: ["unit_name"],
  sortable: { name: "unit_name", sortOrder: "sort_order", isActive: "is_active" },
  defaultSort: "sortOrder",
  parseId: (raw) => String(raw).trim(),
  unique: { column: "unit_name", field: "name" },
  toRow: (b) => pick({ unit_name: b.name, is_active: flag(b.isActive), sort_order: b.sortOrder }),
  toDto: (r) => ({ name: r.unit_name, isActive: Number(r.is_active) === 1, sortOrder: r.sort_order }),
};

async function getUnits(req, res, next) {
  try {
    return res.status(200).json(await listTable(DEF, req.query));
  } catch (err) {
    return next(err);
  }
}

async function createUnit(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(v.unitCreateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    conn = await getConnection();
    await conn.beginTransaction();
    const result = await createInTable(conn, req, DEF, value);
    await conn.commit();
    return res.status(201).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

async function updateUnit(req, res, next) {
  let conn;
  try {
    const id = DEF.parseId(req.params.id);
    const { value, errors } = validateBody(v.unitUpdateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    conn = await getConnection();
    await conn.beginTransaction();
    const result = await updateInTable(conn, req, DEF, id, value);
    await conn.commit();
    return res.status(200).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

async function deleteUnit(req, res, next) {
  let conn;
  try {
    const id = DEF.parseId(req.params.id);
    conn = await getConnection();
    await conn.beginTransaction();
    const result = await deleteFromTable(conn, req, DEF, id);
    await conn.commit();
    return res.status(200).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { getUnits, createUnit, updateUnit, deleteUnit };
