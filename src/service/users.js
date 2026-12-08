// User operations shared by the API and scripts/bootstrap-admin.js. Each
// takes the caller's transaction connection.
const userModels = require("../models/users/userModels");
const roleModels = require("../models/users/roleModels");
const propertyModels = require("../models/config/propertyModels");
const departmentModels = require("../models/config/departmentModels");
const { hashPassword } = require("./passwords");
const { badRequest, conflict } = require("./appErrors");

// Reference checks shared by create / update: each value present must exist
// and be active. Update passes only the values that change, so a user keeps
// a desk, department or role that was deactivated after it was assigned.
async function checkReferences(conn, { deskPropertyCode, departmentId, roleCode }) {
  const details = {};
  if (deskPropertyCode !== undefined) {
    const p = await propertyModels.getPropertyStatusDB(deskPropertyCode, conn);
    if (!p) details.deskPropertyCode = "Unknown property";
    else if (Number(p.is_active) !== 1) details.deskPropertyCode = "Property is inactive";
  }
  if (departmentId !== undefined && departmentId !== null) {
    const d = await departmentModels.getDepartmentStatusDB(departmentId, conn);
    if (!d) details.departmentId = "Unknown department";
    else if (Number(d.is_active) !== 1) details.departmentId = "Department is inactive";
  }
  if (roleCode !== undefined) {
    const r = await roleModels.getRoleByCodeDB(roleCode, conn);
    if (!r) details.roleCode = "Unknown role";
    else if (Number(r.is_active) !== 1) details.roleCode = "Role is inactive";
  }
  if (Object.keys(details).length) throw badRequest("INVALID_REFERENCE", "Unknown or inactive reference", details);
}

// Next Authentication ID (KJ001 ...), inside the creating transaction.
async function nextAuthId(conn, propertyCode) {
  try {
    return await userModels.nextAuthIdDB(propertyCode, conn);
  } catch (err) {
    if (err && err.sqlMessage === "AUTH_ID_SEQUENCE_EXHAUSTED") {
      throw conflict("AUTH_ID_SEQUENCE_EXHAUSTED", `Authentication IDs for ${propertyCode} are used up (999)`);
    }
    throw err;
  }
}

async function createUser(conn, req, actorId, data) {
  await checkReferences(conn, { deskPropertyCode: data.deskPropertyCode, departmentId: data.departmentId, roleCode: data.roleCode });
  if (await userModels.getUserIdByUsernameDB(data.username, conn)) {
    throw conflict("USERNAME_TAKEN", "Username already taken", { username: "Username already taken" });
  }
  const authId = await nextAuthId(conn, data.deskPropertyCode);
  const userId = await userModels.insertUserDB(
    {
      auth_id: authId,
      username: data.username,
      password_hash: await hashPassword(data.password),
      first_name: data.firstName,
      last_name: data.lastName || null,
      email: data.email || null,
      department_id: data.departmentId ?? null,
      desk_property_code: data.deskPropertyCode,
      role_code: data.roleCode,
      is_active: data.isActive === false ? 0 : 1,
      must_change_password: data.mustChangePassword ? 1 : 0,
      created_by: actorId,
      updated_by: actorId,
    },
    conn
  );
  const created = userModels.toDto(await userModels.getUserByIdDB(userId, conn));
  return created;
}

module.exports = { checkReferences, nextAuthId, createUser };
