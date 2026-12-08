// Maintenance mode. OPEN -> COUNTDOWN (10 minutes, deadline from the database
// clock) -> ACTIVE -> OPEN; a countdown can be cancelled back to OPEN.
//
// Non-admin sessions end at the deadline and again at reopen. The deadline is
// settled by whoever comes first: the timer (startTimer), or any request or
// status check after it (current), so a restart cannot skip it. The state
// change is one conditional UPDATE, so the revoke runs exactly once.
//
// While ACTIVE the API refuses non-admin requests in `authenticate`
// (middlewares/loginMiddleware.js). ADMIN is the hardcoded role_code. Scheduled
// jobs do not go through it and keep running.
const maintenanceModels = require("../models/system/maintenanceModels");
const sessionModels = require("../models/auth/sessionModels");
const { getConnection } = require("../models/query");
const { badRequest, conflict } = require("./appErrors");

const ADMIN_ROLE = "ADMIN";
const COUNTDOWN_MINUTES = 10;
const TIMER_MS = 5000;

const isAdmin = (user) => !!user && user.role_code === ADMIN_ROLE;
const isDue = (state) => Number(state.is_due) === 1;

async function inTransaction(fn) {
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// Returns whether this call was the one that activated.
async function settleIfDue() {
  return inTransaction(async (conn) => {
    const activated = await maintenanceModels.activateIfDueDB(conn);
    if (activated) await sessionModels.revokeNonAdminSessionsDB(ADMIN_ROLE, conn);
    return activated;
  });
}

// The state, with a passed deadline settled first.
async function current() {
  const state = await maintenanceModels.getStateDB();
  if (!isDue(state)) return state;
  await settleIfDue();
  return maintenanceModels.getStateDB();
}

// Whether maintenance refuses this user's request. allowed(user): the route's
// own exception (GET /me, the forced password change).
const blocks = (state, user, allowed = () => false) => state.status === "ACTIVE" && !isAdmin(user) && !allowed(user);

// An admin action on the locked row. A deadline that passed in between is a
// conflict: the state on the admin's screen is out of date.
async function change(allowedFrom, apply) {
  await settleIfDue();
  await inTransaction(async (conn) => {
    const state = await maintenanceModels.lockStateDB(conn);
    if (state.status !== allowedFrom || isDue(state)) throw conflict("MAINTENANCE_STATE_CHANGED", "The maintenance state has changed; reload and try again", { status: state.status });
    await apply(conn);
  });
  return maintenanceModels.getStateDB();
}

async function start(user, { reason, expectedReopenAt }) {
  if (expectedReopenAt && !(await maintenanceModels.isAfterCountdownDB(expectedReopenAt, COUNTDOWN_MINUTES))) {
    throw badRequest("VALIDATION_FAILED", "Validation failed", { expectedReopenAt: "Must be after the countdown ends" });
  }
  return change("OPEN", (conn) => maintenanceModels.setCountdownDB({ minutes: COUNTDOWN_MINUTES, reason: reason || null, expectedReopenAt: expectedReopenAt || null, userId: user.user_id }, conn));
}

const cancel = (user) => change("COUNTDOWN", (conn) => maintenanceModels.setOpenDB(user.user_id, conn));

// No countdown: non-admin sessions end with the reopening.
const reopen = (user) =>
  change("ACTIVE", async (conn) => {
    await maintenanceModels.setOpenDB(user.user_id, conn);
    await sessionModels.revokeNonAdminSessionsDB(ADMIN_ROLE, conn);
  });

// Public: remainingSeconds, so the app never needs its own clock to be right.
function statusDto(s) {
  return { status: s.status, remainingSeconds: Number(s.remaining_seconds), reason: s.reason, expectedReopenAt: s.expected_reopen_at, deadlineAt: s.deadline_at, serverTime: s.server_time };
}

function adminDto(s) {
  return { ...statusDto(s), changedAt: s.changed_at, changedBy: s.changed_by ? { id: s.changed_by, name: s.changed_by_name || null } : null };
}

let timer = null;

function startTimer() {
  if (timer) return;
  timer = setInterval(() => settleIfDue().catch((err) => console.error("Maintenance deadline:", err.message)), TIMER_MS);
  timer.unref();
}

function stopTimer() {
  clearInterval(timer);
  timer = null;
}

module.exports = { ADMIN_ROLE, isAdmin, settleIfDue, current, blocks, start, cancel, reopen, statusDto, adminDto, startTimer, stopTimer };
