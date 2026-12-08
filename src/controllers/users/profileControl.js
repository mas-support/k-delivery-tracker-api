const userModels = require("../../models/users/userModels");
const { getConnection } = require("../../models/query");
const { profileUpdateSchema } = require("../../validations/userValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { profileColumns, logProfileChanges } = require("../../service/userProfile");

// "ข้อมูลของฉัน": the signed-in user's own profile; every user has it, no menu
// permission. Scopes and permissions are left out of the answer.

async function profileResult(userId) {
  const u = userModels.toDto(await userModels.getUserByIdDB(userId));
  return {
    authId: u.authId,
    username: u.username,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email,
    departmentId: u.departmentId,
    departmentName: u.departmentName,
    deskPropertyCode: u.deskPropertyCode,
    deskPropertyName: u.deskPropertyName,
    roleCode: u.roleCode,
    roleName: u.roleName,
    isActive: u.isActive,
  };
}

// GET /api/me/profile
async function getProfile(req, res, next) {
  try {
    return res.status(200).json({ result: await profileResult(req.auth.user.user_id) });
  } catch (err) {
    return next(err);
  }
}

// PUT /api/me/profile — first name, last name, email; any other field answers
// 400, department and desk property too (the admin user edit changes those).
// The change log is written in the same transaction.
async function updateProfile(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(profileUpdateSchema, req.body, { strict: true });
    if (errors) return next(validationFailed(errors));
    const userId = req.auth.user.user_id;

    conn = await getConnection();
    await conn.beginTransaction();
    const current = await userModels.getUserByIdDB(userId, conn, { forUpdate: true });
    await userModels.updateUserDB(userId, { ...profileColumns(body, current), updated_by: userId }, conn);
    await logProfileChanges(conn, req, { before: current, actorId: userId, source: "SELF" });
    await conn.commit();
    return res.status(200).json({ result: await profileResult(userId) });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { getProfile, updateProfile };
