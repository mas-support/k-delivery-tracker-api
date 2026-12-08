// Property scope of the signed-in user, from the two views (desk always in
// the access scope; inactive properties drop out of both, except the desk).
// Cached on req.auth for the rest of the request.
//   access: properties whose shipments the user may see / receive / act on
//   send:   destinations the user may create shipments to
//   desk:   the user's desk property (inbound / outbound, canManageShipment rule 2)
//   userId: the user (canManageShipment rule 1)
//   departmentId: the user's department (canManageShipment rule 2)
//   isAdmin: the ADMIN role (canManageShipment rule 3)
const authorizationModels = require("../models/auth/authorizationModels");
const { ADMIN_ROLE } = require("./roleRules");

async function loadScope(req) {
  if (!req.auth.scope) {
    const userId = req.auth.user.user_id;
    const [access, send] = await Promise.all([authorizationModels.getScopeCodesDB("access", userId), authorizationModels.getScopeCodesDB("send", userId)]);
    req.auth.scope = { access: new Set(access), send: new Set(send), all: req.auth.user.access_scope === "ALL", desk: req.auth.user.desk_property_code, userId, departmentId: req.auth.user.department_id ?? null, isAdmin: req.auth.user.role_code === ADMIN_ROLE };
  }
  return req.auth.scope;
}

// Who may manage a shipment (its origin side), any one of:
//   1. the user created it (shipments.created_by), whatever the origin;
//   2. the user's desk property is the creator's desk property and the user's
//      department is the creator's department (both set). The creator's
//      current users row counts (s.creator_desk_property_code /
//      s.creator_department_id, CREATOR_COLUMNS in shipmentModels), not
//      shipments.sender_department_id;
//   3. the user has the ADMIN role (for shipments whose creator left).
// Being at the origin desk gives nothing, and the access scope, also ALL, does
// not widen this. Every origin-side action
// (edit / ship, cancel, split, dispatch, the PDF; not printing) follows
// it, in the API and in actions.canManage the app shows its buttons from.
function canManageShipment(scope, s) {
  if (!s) return false;
  if (scope.isAdmin) return true;
  if (scope.userId && Number(s.created_by) === Number(scope.userId)) return true;
  return scope.departmentId != null && s.creator_department_id != null && !!scope.desk &&
    s.creator_desk_property_code === scope.desk && Number(s.creator_department_id) === Number(scope.departmentId);
}

// "เริ่มขนส่ง" only: canManageShipment, or the user's desk property is the origin.
function canDispatchShipment(scope, s) {
  return canManageShipment(scope, s) || (!!s && s.origin_property_code === scope.desk);
}

// Never shipped: a draft, or a draft cancelled before shipping. The row needs
// status and shipped_at. neverShippedSql is the same on shipments aliased `alias`.
const isNeverShipped = (s) => s.status === "DRAFT" || (s.status === "CANCELLED" && !s.shipped_at);
const neverShippedSql = (alias = "s") => `(${alias}.status = 'DRAFT' OR (${alias}.status = 'CANCELLED' AND ${alias}.shipped_at IS NULL))`;

// Shipments the user may manage (canManageShipment) are always visible,
// never-shipped ones included, even outside the access scope. Any other
// never-shipped one is not; any other shipment is visible when its origin or
// destination is in the access scope. Everything else is answered with 404.
function isVisible(scope, s) {
  if (canManageShipment(scope, s)) return true;
  if (isNeverShipped(s)) return false;
  return scope.access.has(s.origin_property_code) || scope.access.has(s.dest_property_code) || (!!scope.userId && Number(s.created_by) === Number(scope.userId));
}

// isVisible without the ADMIN rule: checkpoints stay within the user's own
// reach, ADMIN or not (the ADMIN rule is for the origin side).
const isVisibleAsUser = (scope, s) => isVisible({ ...scope, isAdmin: false }, s);

// The same rule as SQL on shipments aliased `alias`: { sql, params }, for the
// never-shipped ones and the access scope (Tracking / search adds manageClause
// for what is managed outside it). scope.narrowTo (a report of one property):
// that property only, never-shipped ones by the same rule.
function visibleClause(scope, alias = "s") {
  const manage = manageClause(scope, alias);
  const unshipped = neverShippedSql(alias);
  if (scope.narrowTo) {
    return {
      sql: `((${alias}.origin_property_code = ? OR ${alias}.dest_property_code = ?) AND (NOT ${unshipped} OR ${manage.sql}))`,
      params: [scope.narrowTo, scope.narrowTo, ...manage.params],
    };
  }
  const codes = [...scope.access];
  const mine = `${alias}.created_by = ?`;
  const me = scope.userId || null;
  const draft = `(${unshipped} AND ${manage.sql})`;
  if (!codes.length) return { sql: `(${draft} OR (NOT ${unshipped} AND ${mine}))`, params: [...manage.params, me] };
  return {
    sql: `(${draft} OR (NOT ${unshipped} AND (${alias}.origin_property_code IN (?) OR ${alias}.dest_property_code IN (?) OR ${mine})))`,
    params: [...manage.params, codes, codes, me],
  };
}

// canManageShipment as SQL on shipments aliased `alias`: { sql, params }.
// Tracking / search adds it to visibleClause (reports and the dashboard do not).
function manageClause(scope, alias = "s") {
  if (scope.isAdmin) return { sql: "1 = 1", params: [] };
  const parts = [`${alias}.created_by = ?`];
  const params = [scope.userId || null];
  if (scope.departmentId != null && scope.desk) {
    parts.push(`EXISTS (SELECT 1 FROM users cu WHERE cu.user_id = ${alias}.created_by AND cu.desk_property_code = ? AND cu.department_id = ?)`);
    params.push(scope.desk, scope.departmentId);
  }
  return { sql: `(${parts.join(" OR ")})`, params };
}

// The desk scope: the user's desk property only (users.desk_property_code),
// plus the shipments the user created. Dashboard and outbound show this,
// whatever the access scope; tracking / search, actions and reports keep
// the access scope. Never-shipped ones follow canManageShipment there too,
// without its ADMIN rule: ADMIN reaches other people's through search and detail.
function deskScope(req) {
  const { user } = req.auth;
  const desk = user.desk_property_code;
  return { access: new Set([desk]), send: new Set(), all: false, desk, userId: user.user_id, departmentId: user.department_id ?? null, isAdmin: false };
}

// Outbound and the dashboard's outgoing side, as SQL on a deskScope: what left
// the desk property or the user created; never-shipped ones by manageClause.
function outboundClause(scope, alias = "s") {
  const manage = manageClause(scope, alias);
  const unshipped = neverShippedSql(alias);
  return {
    sql: `((NOT ${unshipped} AND (${alias}.origin_property_code = ? OR ${alias}.created_by = ?)) OR (${unshipped} AND ${manage.sql}))`,
    params: [scope.desk, scope.userId, ...manage.params],
  };
}

// Archived shipments: visible when the origin or the destination is in the
// access scope, or the user created them; access_scope ALL sees every
// archived shipment, also those of properties made inactive since (the view
// lists active properties only).
function isArchiveVisible(scope, s) {
  return scope.all || scope.access.has(s.origin_property_code) || scope.access.has(s.dest_property_code) || (!!scope.userId && Number(s.created_by) === Number(scope.userId));
}

// The same as SQL on archived shipments aliased `alias`: { sql, params }.
function archiveVisibleClause(scope, alias = "s") {
  if (scope.all) return { sql: "1 = 1", params: [] };
  const codes = [...scope.access];
  const me = scope.userId || null;
  if (!codes.length) return { sql: `${alias}.created_by = ?`, params: [me] };
  return { sql: `(${alias}.origin_property_code IN (?) OR ${alias}.dest_property_code IN (?) OR ${alias}.created_by = ?)`, params: [codes, codes, me] };
}

module.exports = { loadScope, deskScope, canManageShipment, canDispatchShipment, isNeverShipped, isVisible, isVisibleAsUser, visibleClause, manageClause, outboundClause, neverShippedSql, isArchiveVisible, archiveVisibleClause };
