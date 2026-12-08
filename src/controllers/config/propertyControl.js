const { TABLE } = require("../../models/config/propertyModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/configValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { flag, pick, listTable, createInTable, updateInTable, deleteFromTable } = require("../../service/configTables");

// /api/master/properties. Codes are immutable after creation. defaultEmail:
// the property's shared address(es) for shipment email (CC, or To when the
// receiver's department has no user with an email).
const DEF = {
  ...TABLE,
  entity: "property",
  notFound: "PROPERTY_NOT_FOUND",
  keyword: ["property_code", "property_name", "remark"],
  sortable: { code: "property_code", name: "property_name", sortOrder: "sort_order", isActive: "is_active" },
  defaultSort: "code",
  parseId: (raw) => String(raw).trim().toUpperCase(),
  toRow: (b) =>
    pick({
      property_code: b.code, property_name: b.name, remark: b.remark === "" ? null : b.remark,
      default_email: b.defaultEmail === "" ? null : b.defaultEmail, is_active: flag(b.isActive), sort_order: b.sortOrder,
    }),
  toDto: (r) => ({ code: r.property_code, name: r.property_name, remark: r.remark, defaultEmail: r.default_email, isActive: Number(r.is_active) === 1, sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at }),
};

async function getProperties(req, res, next) {
  try {
    return res.status(200).json(await listTable(DEF, req.query));
  } catch (err) {
    return next(err);
  }
}

async function createProperty(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(v.propertyCreateSchema, req.body);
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

async function updateProperty(req, res, next) {
  let conn;
  try {
    const id = DEF.parseId(req.params.id);
    const { value, errors } = validateBody(v.propertyUpdateSchema, req.body);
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

async function deleteProperty(req, res, next) {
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

module.exports = { getProperties, createProperty, updateProperty, deleteProperty };
