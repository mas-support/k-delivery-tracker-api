const { TABLE } = require("../../models/config/departmentModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/configValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { badRequest } = require("../../service/appErrors");
const { flag, pick, listTable, createInTable, updateInTable, deleteFromTable } = require("../../service/configTables");

// /api/master/departments. The name is unique.
const DEF = {
  ...TABLE,
  entity: "department",
  notFound: "DEPARTMENT_NOT_FOUND",
  keyword: ["department_name"],
  sortable: { id: "department_id", name: "department_name", sortOrder: "sort_order", isActive: "is_active" },
  defaultSort: "sortOrder",
  parseId: (raw) => {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) throw badRequest("INVALID_PARAMETER", "Department id must be a positive integer");
    return id;
  },
  unique: { column: "department_name", field: "name" },
  toRow: (b) => pick({ department_name: b.name, is_active: flag(b.isActive), sort_order: b.sortOrder }),
  toDto: (r) => ({ id: r.department_id, name: r.department_name, isActive: Number(r.is_active) === 1, sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at }),
};

async function getDepartments(req, res, next) {
  try {
    return res.status(200).json(await listTable(DEF, req.query));
  } catch (err) {
    return next(err);
  }
}

async function createDepartment(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(v.departmentCreateSchema, req.body);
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

async function updateDepartment(req, res, next) {
  let conn;
  try {
    const id = DEF.parseId(req.params.id);
    const { value, errors } = validateBody(v.departmentUpdateSchema, req.body);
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

async function deleteDepartment(req, res, next) {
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

module.exports = { getDepartments, createDepartment, updateDepartment, deleteDepartment };
