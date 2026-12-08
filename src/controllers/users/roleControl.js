const roleModels = require("../../models/users/roleModels");
const authorizationModels = require("../../models/auth/authorizationModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/userValidation");
const { validateBody, validationFailed, parseListQuery, listMeta } = require("../../validations/common");
const { badRequest, notFound, conflict } = require("../../service/appErrors");
const { keywordClause, where } = require("../../service/sqlText");
const perms = require("../../service/roleRules");

const roleNotFound = () => notFound("ROLE_NOT_FOUND", "Role not found");

async function toDto(conn, row, menus) {
  return {
    roleCode: row.role_code,
    roleName: row.role_name,
    description: row.description,
    isActive: Number(row.is_active) === 1,
    isLocked: row.role_code === perms.ADMIN_ROLE,
    userCount: Number(row.user_count),
    activeUserCount: Number(row.active_user_count),
    permissions: perms.toList(await authorizationModels.getRolePermissionMapDB(row.role_code, conn), menus),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadRole(conn, code) {
  const row = await roleModels.getRoleWithCountsDB(code, conn);
  if (!row) throw roleNotFound();
  return toDto(conn, row, await authorizationModels.getMenusDB(conn));
}

function roleCodeParam(raw) {
  const code = String(raw || "").trim().toUpperCase();
  if (!v.ROLE_CODE.test(code)) throw roleNotFound();
  return code;
}


// GET /api/roles
async function getRoles(req, res, next) {
  try {
    const { value: q, errors } = parseListQuery(req.query, { sortable: v.ROLE_SORTABLE, defaultSort: "roleCode" });
    if (errors) return next(validationFailed(errors));
    const w = where();
    if (!q.includeInactive) w.add("r.is_active = 1");
    if (q.keyword) {
      const k = keywordClause(["r.role_code", "r.role_name"], q.keyword);
      w.add(k.sql, k.params);
    }
    const all = await roleModels.getRolesDB(w, { sortColumn: q.sortColumn, order: q.order });
    const rows = all.slice(q.offset, q.offset + q.pageSize);
    const menus = await authorizationModels.getMenusDB();
    const result = [];
    for (const row of rows) result.push(await toDto(null, row, menus));
    return res.status(200).json({ result, meta: listMeta(q, all.length) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/roles/:code
async function getRole(req, res, next) {
  try {
    return res.status(200).json({ result: await loadRole(null, roleCodeParam(req.params.code)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/roles
async function createRole(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(v.roleCreateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actorId = req.auth.user.user_id;
    conn = await getConnection();
    await conn.beginTransaction();
    const menus = await authorizationModels.getMenusDB(conn);
    const unknown = perms.unknownMenus(menus, body.permissions);
    if (unknown.length) throw badRequest("UNKNOWN_MENU", `Unknown menu: ${unknown.join(", ")}`, { permissions: unknown });
    if (await roleModels.getRoleByCodeDB(body.roleCode, conn)) {
      throw conflict("ROLE_CODE_TAKEN", "Role code already exists", { roleCode: "Role code already exists" });
    }
    await roleModels.insertRoleDB({ role_code: body.roleCode, role_name: body.roleName, description: body.description || null, is_active: body.isActive ? 1 : 0, created_by: actorId }, conn);
    await roleModels.replaceRolePermissionsDB(body.roleCode, perms.normalizePermissions(menus, body.permissions), conn);
    const after = await loadRole(conn, body.roleCode);
    await conn.commit();
    return res.status(201).json({ result: after });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// PUT /api/roles/:code — ADMIN keeps every permission and stays active.
// A role in use by active users cannot be deactivated, and a user cannot
// remove their own users-edit right through their own role.
async function updateRole(req, res, next) {
  let conn;
  try {
    const code = roleCodeParam(req.params.code);
    const { value: body, errors } = validateBody(v.roleUpdateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actor = req.auth.user;

    conn = await getConnection();
    await conn.beginTransaction();
    if (!(await roleModels.lockRoleDB(code, conn))) throw roleNotFound();
    const before = await loadRole(conn, code);
    const menus = await authorizationModels.getMenusDB(conn);

    let map = null;
    if (body.permissions !== undefined) {
      const unknown = perms.unknownMenus(menus, body.permissions);
      if (unknown.length) throw badRequest("UNKNOWN_MENU", `Unknown menu: ${unknown.join(", ")}`, { permissions: unknown });
      map = perms.normalizePermissions(menus, body.permissions);
    }
    if (code === perms.ADMIN_ROLE) {
      if (body.isActive === false) throw conflict("ADMIN_ROLE_LOCKED", "The ADMIN role cannot be deactivated");
      if (map && !perms.samePermissions(map, perms.fullPermissions(menus))) {
        throw conflict("ADMIN_ROLE_LOCKED", "The ADMIN role always has every permission");
      }
    }
    if (body.isActive === false && before.isActive && before.activeUserCount > 0) {
      throw conflict("ROLE_IN_USE", "Active users still have this role", { activeUserCount: before.activeUserCount });
    }
    if (map && actor.role_code === code && Number(actor.use_custom_permissions) !== 1 && Number(map.users?.can_edit) !== 1) {
      throw conflict("CANNOT_DEMOTE_SELF", "You cannot remove your own Users & roles edit right");
    }

    const update = { updated_by: actor.user_id };
    if (body.roleName !== undefined) update.role_name = body.roleName;
    if (body.description !== undefined) update.description = body.description || null;
    if (body.isActive !== undefined) update.is_active = body.isActive ? 1 : 0;
    await roleModels.updateRoleDB(code, update, conn);
    if (map) await roleModels.replaceRolePermissionsDB(code, map, conn);

    const after = await loadRole(conn, code);
    await conn.commit();
    return res.status(200).json({ result: after });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// DELETE /api/roles/:code — only when no user (active or not) has the role.
async function deleteRole(req, res, next) {
  let conn;
  try {
    const code = roleCodeParam(req.params.code);
    conn = await getConnection();
    await conn.beginTransaction();
    if (!(await roleModels.lockRoleDB(code, conn))) throw roleNotFound();
    if (code === perms.ADMIN_ROLE) throw conflict("ADMIN_ROLE_LOCKED", "The ADMIN role cannot be deleted");
    const before = await loadRole(conn, code);
    if (before.userCount > 0) throw conflict("ROLE_IN_USE", "Users still have this role", { userCount: before.userCount });
    await roleModels.deleteRoleDB(code, conn);
    await conn.commit();
    return res.status(200).json({ result: { roleCode: code, deleted: true } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { getRoles, getRole, createRole, updateRole, deleteRole };
