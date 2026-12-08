const rateLimit = require("express-rate-limit");
const config = require("../config/env");
const features = require("../config/features");
const userModels = require("../models/users/userModels");
const authorizationModels = require("../models/auth/authorizationModels");
const sessionModels = require("../models/auth/sessionModels");
const { verifyAccessToken } = require("../service/sessions");
const maintenance = require("../service/maintenance");
const { hasPerm } = require("../service/roleRules");
const { unauthorized, forbidden, AppError } = require("../service/appErrors");
const { send } = require("./errorHandler");

// Verifies the access token, then loads the user on every request: a
// deactivated user is refused at once (not when the token expires), and the
// permissions come from v_user_effective_permissions, so a role or
// permission change applies to the next request. A token issued before the
// user's last password change is refused (seconds; the same second passes),
// with the expired token's answer: the app then tries one refresh, which works
// for another tab of the browser that changed it and fails on a revoked
// device. The token's session (sid) must be live: logout, a password change or
// a reset end it at once (401 SESSION_REVOKED; the app tries one refresh, and
// the cookie decides who the tab is now). req.auth = { user, permissions }.
//
// Maintenance is enforced here, so a route is covered unless it opts out: while
// ACTIVE every non-admin request gets 503 MAINTENANCE_ACTIVE, except the routes
// built with their own `allowed` (GET /me, the forced password change). A
// passed deadline is settled before the session check, so the first request
// after it already finds its session revoked.
const authenticator = (allowed) => async function authenticate(req, res, next) {
  try {
    const header = req.get("authorization") || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return next(unauthorized("NO_TOKEN", "Authorization: Bearer <token> is required"));

    let payload;
    try {
      payload = verifyAccessToken(match[1].trim());
    } catch (err) {
      if (err && err.name === "TokenExpiredError") return next(unauthorized("TOKEN_EXPIRED", "Access token has expired"));
      return next(unauthorized("TOKEN_INVALID", "Invalid access token"));
    }

    const userId = Number(payload.sub);
    const user = Number.isInteger(userId) ? await userModels.getUserForAuthDB(userId) : null;
    if (!user || Number(user.is_active) !== 1) {
      return next(unauthorized("ACCOUNT_INACTIVE", "This account is no longer active"));
    }
    if (payload.iat < Number(user.password_changed_ts)) return next(unauthorized("TOKEN_EXPIRED", "Access token has expired"));
    const state = await maintenance.current();
    if (!Number.isInteger(payload.sid) || !(await sessionModels.isSessionLiveDB(payload.sid, userId))) {
      return next(unauthorized("SESSION_REVOKED", "This session has ended"));
    }
    if (maintenance.blocks(state, user, allowed)) return next(new AppError(503, "MAINTENANCE_ACTIVE", "The system is closed for maintenance"));
    req.auth = { user, permissions: await authorizationModels.getEffectivePermissionMapDB(user.user_id) };
    return next();
  } catch (err) {
    return next(err);
  }
};

const authenticate = authenticator();
const authenticateDuringMaintenance = authenticator(() => true);
const authenticateForcedChange = authenticator((user) => Number(user.must_change_password) === 1);

// The admin pages: the hardcoded role, not a menu permission. After authenticate.
function requireAdmin(req, res, next) {
  return next(maintenance.isAdmin(req.auth.user) ? undefined : forbidden("PERMISSION_DENIED", "This page is for administrators only"));
}

// "ข้อมูลของฉัน" switched off (config/features.js). Both run after authenticate.
const selfProfileDisabled = () => forbidden("SELF_PROFILE_DISABLED", "This feature is not available yet");

function requireSelfProfile(req, res, next) {
  return next(features.SELF_PROFILE_ENABLED ? undefined : selfProfileDisabled());
}

// The forced change (must_change_password = 1) stays open: without it those
// accounts could never get past the change-password page.
function requireSelfProfileOrForcedChange(req, res, next) {
  const forced = Number(req.auth.user.must_change_password) === 1;
  return next(features.SELF_PROFILE_ENABLED || forced ? undefined : selfProfileDisabled());
}

function has(req, menu, level) {
  return hasPerm(req.auth, menu, level);
}

// requirePermission("users", "edit") — 403 PERMISSION_DENIED otherwise.
function requirePermission(menu, level) {
  return (req, res, next) => {
    if (has(req, menu, level)) return next();
    return next(forbidden("PERMISSION_DENIED", `The ${menu} ${level} permission is required`, { menu, level }));
  };
}

// Any one of [[menu, level], ...] is enough.
function requireAnyPermission(pairs) {
  return (req, res, next) => {
    if (pairs.some(([menu, level]) => has(req, menu, level))) return next();
    return next(
      forbidden("PERMISSION_DENIED", `One of these permissions is required: ${pairs.map((p) => p.join(".")).join(", ")}`, {
        anyOf: pairs.map(([menu, level]) => ({ menu, level })),
      })
    );
  };
}

// Per-IP limit for the password endpoints (login, change-password); the
// account lockout protects each username on top of this.
const passwordRateLimit = rateLimit({
  windowMs: config.auth.loginRateLimitWindowMs,
  limit: config.auth.loginRateLimitMax,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => send(res, 429, "TOO_MANY_REQUESTS", "Too many attempts; try again later"),
});

module.exports = { authenticate, authenticateDuringMaintenance, authenticateForcedChange, requireAdmin, requirePermission, requireAnyPermission, requireSelfProfile, requireSelfProfileOrForcedChange, passwordRateLimit, has };
