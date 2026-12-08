const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const config = require("../config/env");
// The caller's address for user_sessions.ip_address. req.ip honours the app's
// "trust proxy" setting; the IPv4-mapped prefix is stripped.
function clientIp(req) {
  const ip = (req && req.ip) || null;
  return ip ? String(ip).replace(/^::ffff:/, "").slice(0, 45) : null;
}
const sessionModels = require("../models/auth/sessionModels");

// Access token: JWT holding only the user id (sub), role code and session id
// (sid). Everything else (active flag, permissions, scopes) is loaded per
// request, and the session must still be live: logout ends the token at once.
function signAccessToken(user, sessionId) {
  const token = jwt.sign({ sub: String(user.user_id), role: user.role_code, sid: sessionId }, config.auth.jwtSecret, {
    expiresIn: config.auth.accessTokenTtl,
    algorithm: "HS256",
  });
  const { iat, exp } = jwt.decode(token);
  return { accessToken: token, expiresIn: exp - iat };
}

function verifyAccessToken(token) {
  return jwt.verify(token, config.auth.jwtSecret, { algorithms: ["HS256"] });
}

// Refresh token: 256 random bits, sent only as an httpOnly cookie. The
// database keeps its SHA-256 (user_sessions.token_hash), never the token.
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

const newRefreshToken = () => crypto.randomBytes(32).toString("base64url");
const clientOf = (req) => ({
  ip_address: clientIp(req),
  user_agent: String((req && req.get && req.get("user-agent")) || "").slice(0, 255) || null,
  ttlDays: config.auth.refreshTokenTtlDays,
});

// -> { refreshToken, sessionId }
async function createSession(conn, userId, req) {
  const refreshToken = newRefreshToken();
  const r = await sessionModels.insertSessionDB({ user_id: userId, token_hash: hashToken(refreshToken), ...clientOf(req) }, conn);
  return { refreshToken, sessionId: r.insertId };
}

// A new refresh token on the same session row: the old token stops working,
// the access tokens of the session (other tabs of this browser) go on.
async function rotateSession(conn, sessionId, req) {
  const refreshToken = newRefreshToken();
  await sessionModels.rotateSessionDB(sessionId, { token_hash: hashToken(refreshToken), ...clientOf(req) }, conn);
  return refreshToken;
}

// ---- cookie --------------------------------------------------------------------
const COOKIE_PATH = "/api/auth";

function setRefreshCookie(res, token) {
  res.cookie(config.auth.refreshCookieName, token, {
    httpOnly: true,
    secure: config.auth.cookieSecure,
    sameSite: "strict",
    path: COOKIE_PATH,
    maxAge: config.auth.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(config.auth.refreshCookieName, {
    httpOnly: true,
    secure: config.auth.cookieSecure,
    sameSite: "strict",
    path: COOKIE_PATH,
  });
}

function readRefreshCookie(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === config.auth.refreshCookieName) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim()) || null;
      } catch {
        return null; // not something we set: as good as no cookie
      }
    }
  }
  return null;
}

module.exports = { clientIp, signAccessToken, verifyAccessToken, hashToken, createSession, rotateSession, setRefreshCookie, clearRefreshCookie, readRefreshCookie };
