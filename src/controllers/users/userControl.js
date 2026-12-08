const userModels = require("../../models/users/userModels");
const sessionModels = require("../../models/auth/sessionModels");
const authorizationModels = require("../../models/auth/authorizationModels");
const propertyModels = require("../../models/config/propertyModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/userValidation");
const { validateBody, validationFailed, parseListQuery, listMeta } = require("../../validations/common");
const { badRequest, notFound, conflict } = require("../../service/appErrors");
const { hashPassword } = require("../../service/passwords");
const { keywordClause, where } = require("../../service/sqlText");
const { checkReferences, createUser } = require("../../service/users");
const { profileColumns, logProfileChanges, logPasswordChange } = require("../../service/userProfile");
const perms = require("../../service/roleRules");

const userNotFound = () => notFound("USER_NOT_FOUND", "User not found");

function parseUserId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("INVALID_PARAMETER", "User id must be a positive integer");
  return id;
}

async function loadUserOr404(conn, userId, opts) {
  const row = await userModels.getUserByIdDB(userId, conn, opts);
  if (!row) throw userNotFound();
  return row;
}

// Full user view: info + the stored permissions (custom or role's) + lists.
async function detail(conn, userId) {
  const user = userModels.toDto(await loadUserOr404(conn, userId));
  const menus = await authorizationModels.getMenusDB(conn);
  const source = user.useCustomPermissions ? await authorizationModels.getUserPermissionMapDB(userId, conn) : await authorizationModels.getRolePermissionMapDB(user.roleCode, conn);
  return {
    ...user,
    permissions: perms.toList(source, menus),
    ...(await userModels.getPropertyListsDB(userId, conn)),
  };
}

// A user who may create shipments and sends to SELECTED properties must have
// at least one destination (prototype validateDraft).
function checkSendRule({ sendScope, sendCount, permissionMap }) {
  if (sendScope === "SELECTED" && sendCount === 0 && Number(permissionMap.create?.can_edit) === 1) {
    throw badRequest("SEND_PROPERTIES_REQUIRED", "A user who can create shipments needs at least one destination", {
      sendProperties: "Select at least one destination",
    });
  }
}

// GET /api/users
async function getUsers(req, res, next) {
  try {
    const { value: q, errors } = parseListQuery(req.query, { sortable: v.USER_SORTABLE, defaultSort: "authId", extra: v.userListExtra });
    if (errors) return next(validationFailed(errors));
    const w = where();
    if (!q.includeInactive) w.add("u.is_active = 1");
    if (q.roleCode) w.add("u.role_code = ?", [q.roleCode]);
    if (q.deskPropertyCode) w.add("u.desk_property_code = ?", [q.deskPropertyCode]);
    if (q.keyword) {
      const k = keywordClause(["u.auth_id", "u.username", "u.first_name", "u.last_name"], q.keyword);
      w.add(k.sql, k.params);
    }
    const total = await userModels.countUsersDB(w);
    const rows = await userModels.getUsersDB(w, { sortColumn: q.sortColumn, order: q.order, limit: q.pageSize, offset: q.offset });
    const result = rows.map((r) => ({ ...userModels.toDto(r), sendPropertyCount: Number(r.send_count), accessPropertyCount: Number(r.access_count) }));
    return res.status(200).json({ result, meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/users/:id
async function getUser(req, res, next) {
  try {
    return res.status(200).json({ result: await detail(null, parseUserId(req.params.id)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/users — Authentication ID is generated from the desk property.
async function createUserAccount(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(v.userCreateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    conn = await getConnection();
    await conn.beginTransaction();
    const created = await createUser(conn, req, req.auth.user.user_id, value);
    const result = await detail(conn, created.id);
    await conn.commit();
    return res.status(201).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// PUT /api/users/:id — info only (name, email, department, desk, role,
// active). The Authentication ID never changes, even when the desk does.
async function updateUserInfo(req, res, next) {
  let conn;
  try {
    const userId = parseUserId(req.params.id);
    const { value: body, errors } = validateBody(v.userUpdateInfoSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actorId = req.auth.user.user_id;

    conn = await getConnection();
    await conn.beginTransaction();
    const current = await loadUserOr404(conn, userId, { forUpdate: true });
    const isSelf = userId === actorId;

    const roleChanges = body.roleCode !== undefined && body.roleCode !== current.role_code;
    const deactivates = body.isActive === false && Number(current.is_active) === 1;
    const deskChanges = body.deskPropertyCode !== undefined && body.deskPropertyCode !== current.desk_property_code;
    const deptChanges = body.departmentId !== undefined && body.departmentId !== current.department_id;

    if (isSelf && deactivates) throw conflict("CANNOT_DEACTIVATE_SELF", "You cannot deactivate your own account");
    if (isSelf && roleChanges) throw conflict("CANNOT_CHANGE_OWN_ROLE", "You cannot change your own role");
    if (current.role_code === perms.ADMIN_ROLE && Number(current.is_active) === 1 && (deactivates || roleChanges)) {
      if ((await userModels.countOtherActiveAdminsDB(userId, conn)) === 0) {
        throw conflict("LAST_ADMIN", "This is the last active ADMIN; keep at least one");
      }
    }
    await checkReferences(conn, {
      deskPropertyCode: deskChanges ? body.deskPropertyCode : undefined,
      departmentId: deptChanges ? body.departmentId : undefined,
      roleCode: roleChanges ? body.roleCode : undefined,
    });

    const update = { ...profileColumns(body, current), updated_by: actorId };
    if (roleChanges) update.role_code = body.roleCode;
    if (body.isActive !== undefined) update.is_active = body.isActive ? 1 : 0;
    // The ADMIN role is locked to its full permissions: no per-user override.
    if (roleChanges && body.roleCode === perms.ADMIN_ROLE) update.use_custom_permissions = 0;
    await userModels.updateUserDB(userId, update, conn);

    if (roleChanges && body.roleCode === perms.ADMIN_ROLE) await userModels.replaceUserPermissionsDB(userId, null, conn);
    // The desk is always in the access scope, so it is never stored as extra.
    if (deskChanges) await userModels.deleteAccessPropertyDB(userId, body.deskPropertyCode, conn);

    const after = userModels.toDto(await userModels.getUserByIdDB(userId, conn));
    if (roleChanges) {
      const sendCount = (await userModels.getPropertyListsDB(userId, conn)).sendProperties.length;
      checkSendRule({ sendScope: after.sendScope, sendCount, permissionMap: await authorizationModels.getEffectivePermissionMapDB(userId, conn) });
    }
    if (deactivates) await sessionModels.revokeAllSessionsDB(userId, conn);
    await logProfileChanges(conn, req, { before: current, actorId, source: "ADMIN" });

    const result = await detail(conn, userId);
    await conn.commit();
    return res.status(200).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// PUT /api/users/:id/permissions — menu permissions (role or custom) and the
// send / access property scopes, saved separately from the info, like the
// prototype. Full replacement.
async function updateUserPermissions(req, res, next) {
  let conn;
  try {
    const userId = parseUserId(req.params.id);
    const { value: body, errors } = validateBody(v.userPermissionsSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actorId = req.auth.user.user_id;

    conn = await getConnection();
    await conn.beginTransaction();
    const current = await loadUserOr404(conn, userId, { forUpdate: true });
    const menus = await authorizationModels.getMenusDB(conn);

    if (body.useCustomPermissions && current.role_code === perms.ADMIN_ROLE) {
      throw conflict("ADMIN_PERMISSIONS_LOCKED", "ADMIN users always have every permission; custom permissions are not allowed");
    }
    const unknown = perms.unknownMenus(menus, body.permissions);
    if (unknown.length) throw badRequest("UNKNOWN_MENU", `Unknown menu: ${unknown.join(", ")}`, { permissions: unknown });

    const custom = body.useCustomPermissions ? perms.normalizePermissions(menus, body.permissions) : null;
    const newEffective = custom || (await authorizationModels.getRolePermissionMapDB(current.role_code, conn));
    if (userId === actorId && !perms.samePermissions(newEffective, await authorizationModels.getEffectivePermissionMapDB(userId, conn))) {
      throw conflict("CANNOT_CHANGE_OWN_PERMISSIONS", "You cannot change your own menu permissions");
    }

    const codes = [...new Set([...body.sendProperties, ...body.accessProperties])];
    if (codes.length) {
      const found = await propertyModels.getExistingPropertyCodesDB(codes, conn);
      const missing = codes.filter((c) => !found.includes(c));
      if (missing.length) throw badRequest("INVALID_REFERENCE", `Unknown property: ${missing.join(", ")}`, { properties: missing });
    }
    const sendList = body.sendScope === "SELECTED" ? body.sendProperties : [];
    const accessList = body.accessScope === "SELECTED" ? body.accessProperties.filter((c) => c !== current.desk_property_code) : [];
    checkSendRule({ sendScope: body.sendScope, sendCount: sendList.length, permissionMap: newEffective });

    await userModels.updateUserDB(userId, { use_custom_permissions: custom ? 1 : 0, send_scope: body.sendScope, access_scope: body.accessScope, updated_by: actorId }, conn);
    await userModels.replaceUserPermissionsDB(userId, custom, conn);
    await userModels.replacePropertyListDB("user_send_properties", userId, sendList, conn);
    await userModels.replacePropertyListDB("user_access_properties", userId, accessList, conn);

    const after = await detail(conn, userId);
    await conn.commit();
    return res.status(200).json({ result: after });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/users/:id/reset-password { newPassword, confirmPassword }
// A user manager sets the password (no old password, no forced change). It
// clears any lockout and revokes every session of that user.
async function resetUserPassword(req, res, next) {
  let conn;
  try {
    const userId = parseUserId(req.params.id);
    const { value, errors } = validateBody(v.resetPasswordSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actorId = req.auth.user.user_id;
    if (userId === actorId) throw conflict("USE_CHANGE_PASSWORD", "Use change-password for your own account");

    conn = await getConnection();
    await conn.beginTransaction();
    await loadUserOr404(conn, userId, { forUpdate: true });
    await userModels.setPasswordDB(userId, await hashPassword(value.newPassword), actorId, conn, { clearLockout: true });
    await logPasswordChange(conn, req, { userId, actorId, source: "ADMIN" });
    const revoked = await sessionModels.revokeAllSessionsDB(userId, conn);
    await conn.commit();
    return res.status(200).json({ result: { id: userId, sessionsRevoked: revoked } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { getUsers, getUser, createUserAccount, updateUserInfo, updateUserPermissions, resetUserPassword };
