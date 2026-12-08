const { TABLE } = require("../../models/config/returnReasonModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/configValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { flag, pick, listTable, createInTable, updateInTable, deleteFromTable } = require("../../service/configTables");

// /api/master/return-reasons. Codes are immutable after creation.
const DEF = {
  ...TABLE,
  entity: "return_reason",
  notFound: "RETURN_REASON_NOT_FOUND",
  keyword: ["reason_code", "reason_name"],
  sortable: { code: "reason_code", name: "reason_name", sortOrder: "sort_order", isActive: "is_active" },
  defaultSort: "sortOrder",
  parseId: (raw) => String(raw).trim().toUpperCase(),
  toRow: (b) => pick({ reason_code: b.code, reason_name: b.name, requires_note: flag(b.requiresNote), is_active: flag(b.isActive), sort_order: b.sortOrder }),
  toDto: (r) => ({ code: r.reason_code, name: r.reason_name, requiresNote: Number(r.requires_note) === 1, isActive: Number(r.is_active) === 1, sortOrder: r.sort_order }),
};

async function getReturnReasons(req, res, next) {
  try {
    return res.status(200).json(await listTable(DEF, req.query));
  } catch (err) {
    return next(err);
  }
}

async function createReturnReason(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(v.returnReasonCreateSchema, req.body);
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

async function updateReturnReason(req, res, next) {
  let conn;
  try {
    const id = DEF.parseId(req.params.id);
    const { value, errors } = validateBody(v.returnReasonUpdateSchema, req.body);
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

async function deleteReturnReason(req, res, next) {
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

module.exports = { getReturnReasons, createReturnReason, updateReturnReason, deleteReturnReason };
