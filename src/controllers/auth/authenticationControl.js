const userModels = require("../../models/users/userModels");
const sessionModels = require("../../models/auth/sessionModels");
const appSettingModels = require("../../models/config/appSettingModels");
const { getConnection } = require("../../models/query");
const { loginSchema, changePasswordSchema } = require("../../validations/authValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { unauthorized, badRequest } = require("../../service/appErrors");
const { verifyPassword, hashPassword, DUMMY_HASH } = require("../../service/passwords");
const sessions = require("../../service/sessions");
const { logPasswordChange } = require("../../service/userProfile");
const maintenance = require("../../service/maintenance");

// One answer for unknown user, wrong password, inactive and locked accounts,
// so the response never tells which usernames exist.
const invalidCredentials = () => unauthorized("INVALID_CREDENTIALS", "Invalid username or password, or the account is temporarily locked");

function loginUser(row) {
  return {
    id: row.user_id,
    authId: row.auth_id,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    roleCode: row.role_code,
    mustChangePassword: Number(row.must_change_password) === 1,
  };
}

// Revokes the session of the request's refresh cookie, whoever it belongs to.
async function revokePresentedSession(conn, req) {
  const token = sessions.readRefreshCookie(req);
  if (!token) return;
  const session = await sessionModels.lockSessionDB(sessions.hashToken(token), conn);
  if (session && !session.revoked_at) await sessionModels.revokeSessionDB(session.session_id, conn);
}

// The login attempt inside its transaction: failed-login counter and lockout
// (users.failed_login_count, locked_until), last_login_at on success.
async function attemptLogin(conn, req, username, password) {
  const maxFailed = await appSettingModels.getNumberSettingDB("login_max_failed", 5, conn);
  const lockMinutes = await appSettingModels.getNumberSettingDB("login_lock_minutes", 15, conn);
  const user = await userModels.getUserForLoginDB(username, conn);
  const fail = () => ({ ok: false });

  if (!user) {
    await verifyPassword(password, DUMMY_HASH);
    return fail();
  }
  if (Number(user.is_locked) === 1) return fail();

  if (!(await verifyPassword(password, user.password_hash))) {
    const count = Number(user.failed_login_count) + 1;
    if (count >= maxFailed) {
      await userModels.lockUserDB(user.user_id, lockMinutes, conn);
      return fail();
    }
    await userModels.setFailedLoginCountDB(user.user_id, count, conn);
    return fail();
  }
  if (Number(user.is_active) !== 1) return fail();

  await userModels.markLoginSuccessDB(user.user_id, conn);
  // The new cookie replaces this one, so nobody could log that session out:
  // it ends here, and tabs still holding its access token get SESSION_REVOKED.
  await revokePresentedSession(conn, req);
  return { ok: true, user, ...(await sessions.createSession(conn, user.user_id, req)) };
}

// POST /api/auth/login { username, password }
// Lockout: login_max_failed wrong passwords in a row lock the account for
// login_lock_minutes (app_settings). While locked, even the right password
// fails.
async function login(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(loginSchema, req.body);
    if (errors) return next(validationFailed(errors));
    await maintenance.current(); // a passed deadline first: it must not end this new session
    conn = await getConnection();
    await conn.beginTransaction();
    const outcome = await attemptLogin(conn, req, value.username, value.password);
    await conn.commit();

    if (!outcome.ok) return next(invalidCredentials()); // the cookie stays: other tabs still use it
    sessions.setRefreshCookie(res, outcome.refreshToken);
    return res.status(200).json({ result: { ...sessions.signAccessToken(outcome.user, outcome.sessionId), user: loginUser(outcome.user) } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/auth/refresh (refresh cookie) — rotates: the same session gets a new
// token, so the old token is unknown from now on and the session's access
// tokens (other tabs) stay valid. A revoked session is refused. The answer
// carries userId: the cookie is shared by the browser's tabs, so it may be
// another user's by now, and the app must not go on as that user.
async function refresh(req, res, next) {
  let conn;
  try {
    const token = sessions.readRefreshCookie(req);
    if (!token) return next(unauthorized("REFRESH_TOKEN_MISSING", "No refresh token"));

    await maintenance.current(); // a passed deadline first: this session may just have ended
    conn = await getConnection();
    await conn.beginTransaction();
    let outcome;
    const session = await sessionModels.lockSessionWithUserDB(sessions.hashToken(token), conn);
    if (!session) outcome = { error: "REFRESH_TOKEN_INVALID" };
    else if (session.revoked_at) {
      outcome = { error: "REFRESH_TOKEN_REVOKED" };
    } else if (Number(session.is_expired) === 1) outcome = { error: "REFRESH_TOKEN_EXPIRED" };
    else if (Number(session.is_active) !== 1) {
      await sessionModels.revokeAllSessionsDB(session.user_id, conn);
      outcome = { error: "ACCOUNT_INACTIVE" };
    } else {
      const refreshToken = await sessions.rotateSession(conn, session.session_id, req);
      outcome = { user: { user_id: session.user_id, role_code: session.role_code }, refreshToken, sessionId: session.session_id };
    }
    await conn.commit();

    if (outcome.error) {
      sessions.clearRefreshCookie(res);
      return next(unauthorized(outcome.error, "Session is no longer valid; please log in again"));
    }
    sessions.setRefreshCookie(res, outcome.refreshToken);
    return res.status(200).json({ result: { ...sessions.signAccessToken(outcome.user, outcome.sessionId), userId: outcome.user.user_id } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/auth/logout (refresh cookie) — works with an expired access token.
async function logout(req, res, next) {
  let conn;
  try {
    if (sessions.readRefreshCookie(req)) {
      conn = await getConnection();
      await conn.beginTransaction();
      await revokePresentedSession(conn, req);
      await conn.commit();
    }
    sessions.clearRefreshCookie(res);
    return res.status(200).json({ result: { loggedOut: true } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/auth/change-password { currentPassword, newPassword, confirmPassword }
// The signed-in user's own password. Every session is revoked and a fresh
// one issued, so other devices are signed out but this one stays in. The
// change log row (no values) is written in the same transaction.
async function changePassword(req, res, next) {
  let conn;
  try {
    const { value, errors } = validateBody(changePasswordSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const userId = req.auth.user.user_id;

    conn = await getConnection();
    await conn.beginTransaction();
    const hash = await userModels.getPasswordHashDB(userId, conn);
    if (!(await verifyPassword(value.currentPassword, hash))) {
      throw badRequest("INVALID_CURRENT_PASSWORD", "รหัสผ่านปัจจุบันไม่ถูกต้อง", { currentPassword: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
    }
    if (await verifyPassword(value.newPassword, hash)) {
      throw badRequest("PASSWORD_UNCHANGED", "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม", { newPassword: "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม" });
    }
    await userModels.setPasswordDB(userId, await hashPassword(value.newPassword), userId, conn);
    await logPasswordChange(conn, req, { userId, actorId: userId, source: "SELF" });
    await sessionModels.revokeAllSessionsDB(userId, conn);
    const { refreshToken, sessionId } = await sessions.createSession(conn, userId, req);
    await conn.commit();

    sessions.setRefreshCookie(res, refreshToken);
    return res.status(200).json({ result: sessions.signAccessToken(req.auth.user, sessionId) });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { login, refresh, logout, changePassword };
