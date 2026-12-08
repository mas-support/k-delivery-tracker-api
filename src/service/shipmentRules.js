// Shipment flow rules (docs/screens-and-statuses.md). The server is
// authoritative; every detail / list row carries `actions` computed here, so
// the app shows exactly the buttons the API will accept.
const { forbidden, conflict } = require("./appErrors");
const { hasPerm } = require("./roleRules");
const { bangkokToday } = require("./bangkokTime");
const { canManageShipment, canDispatchShipment, isNeverShipped, isVisible, isVisibleAsUser } = require("./propertyScope");

// Reading a shipment: any one of these menu levels.
const SHIPMENT_READ = [["dashboard", "view"], ["inbound", "view"], ["outbound", "view"], ["track", "view"]];

const MOVING = ["SHIPPED", "IN_TRANSIT"];
const FINISHED = ["RECEIVED", "PARTIAL", "RETURNED", "CANCELLED"];
const STATUSES = ["DRAFT", "SHIPPED", "IN_TRANSIT", "RECEIVED", "PARTIAL", "RETURNING", "RETURNED", "CANCELLED"];

// Statuses in which the sender may still edit, split and cancel: the draft,
// and a shipment on its way that nobody has received or returned yet.
const OPEN = ["DRAFT", ...MOVING];

// action -> menu permissions (any one), the side whose property must be in
// the access scope, and the statuses the action starts from. side "desk":
// the origin-side actions, allowed only to users who may manage the shipment
// (propertyScope.canManageShipment: its creator, the creator's desk +
// department colleagues, or ADMIN; the access scope does not widen it).
const ACTIONS = {
  // After shipping, origin / destination / tracking number are locked (the
  // number encodes both); everything else stays editable.
  edit: { perms: [["create", "edit"], ["outbound", "edit"]], side: "desk", from: OPEN },
  // Splitting follows editing (and needs 2 boxes or more).
  split: { perms: [["create", "edit"], ["outbound", "edit"]], side: "desk", from: OPEN },
  ship: { perms: [["outbound", "edit"]], side: "desk", from: ["DRAFT"] },
  // A draft is cancelled with outbound edit; a shipped one needs the outbound
  // "cancel" level (ยกเลิก) and a reason. Shipments are never deleted.
  cancel: { perms: [["outbound", "edit"]], side: "desk", from: ["DRAFT"] },
  cancelShipped: { perms: [["outbound", "cancel"]], side: "desk", from: MOVING },
  receive: { perms: [["inbound", "edit"]], side: "dest", from: MOVING },
  return: { perms: [["inbound", "edit"]], side: "dest", from: MOVING },
  confirmReturn: { perms: [["outbound", "edit"]], side: "origin", from: ["RETURNING"] },
  checkpoint: { perms: [["track", "edit"]], side: "reach", from: [...MOVING, "RETURNING"] },
  // "เริ่มขนส่ง": outbound edit or track edit, canDispatchShipment. Only from SHIPPED.
  dispatch: { perms: [["outbound", "edit"], ["track", "edit"]], side: "dispatch", from: ["SHIPPED"] },
};

// The error an action would get on this shipment, or null when allowed.
// Visibility (404) is checked by the caller before this.
function actionError(name, auth, scope, s) {
  const rule = ACTIONS[name];
  if (!rule.perms.some(([m, l]) => hasPerm(auth, m, l))) {
    return forbidden("PERMISSION_DENIED", `One of these permissions is required: ${rule.perms.map((p) => p.join(".")).join(", ")}`, {
      anyOf: rule.perms.map(([menu, level]) => ({ menu, level })),
    });
  }
  if (rule.side === "desk") {
    if (!canManageShipment(scope, s)) {
      return forbidden("SCOPE_DENIED", "Only the creator, the creator's colleagues (same desk property and department) or an admin may do this", { side: "origin", property: s.origin_property_code, desk: scope.desk });
    }
  } else if (rule.side === "dispatch") {
    if (!canDispatchShipment(scope, s)) {
      return forbidden("SCOPE_DENIED", "Only users who may manage the shipment or whose desk property is the origin may do this", { side: "origin", property: s.origin_property_code, desk: scope.desk });
    }
  } else if (rule.side === "reach") {
    // A never-shipped one goes on to the status answer below.
    if (!isNeverShipped(s) && !isVisibleAsUser(scope, s)) return forbidden("SCOPE_DENIED", "This shipment is not in your access scope", { side: "any" });
  } else if (rule.side) {
    const code = rule.side === "origin" ? s.origin_property_code : s.dest_property_code;
    if (!scope.access.has(code)) {
      return forbidden("SCOPE_DENIED", `The ${rule.side === "origin" ? "origin" : "destination"} property is not in your access scope`, { side: rule.side, property: code });
    }
  }
  if (s.status === "CANCELLED" && !rule.from.includes("CANCELLED")) {
    return conflict("SHIPMENT_CANCELLED", "This shipment was cancelled", { status: s.status, reason: s.cancel_reason || null });
  }
  if (!rule.from.includes(s.status)) {
    return conflict("INVALID_STATUS_TRANSITION", `Not allowed while the shipment is ${s.status}`, { status: s.status, allowedFrom: rule.from });
  }
  return null;
}

function assertAction(name, auth, scope, s) {
  const err = actionError(name, auth, scope, s);
  if (err) throw err;
}

function allowedActions(auth, scope, s) {
  const out = {};
  for (const name of ["edit", "ship", "cancel", "receive", "return", "confirmReturn", "checkpoint", "dispatch"]) {
    out[name] = actionError(name, auth, scope, s) === null;
  }
  if (!out.cancel) out.cancel = actionError("cancelShipped", auth, scope, s) === null;
  // Split needs the box count (NULL = not entered) and 2 boxes or more.
  out.split = out.edit && s.box_count != null && Number(s.box_count) >= 2;
  // canManage: canManageShipment (origin-side actions; the app's Select-mode
  // ticks). Printing does not use it: label = has a tracking number, for
  // anyone who can view the shipment.
  out.canManage = canManageShipment(scope, s);
  // canDispatch: canDispatchShipment; the app's เริ่มขนส่ง button and Select-mode count.
  out.canDispatch = canDispatchShipment(scope, s);
  out.label = !!s.tracking_no;
  return out;
}

// Whether the normal shipment routes would answer this user for this shipment
// (a menu to read with, and the current scope or canManageShipment).
function canOpenShipment(auth, scope, s) {
  return SHIPMENT_READ.some(([m, l]) => hasPerm(auth, m, l)) && isVisible(scope, s);
}

function fullName(u) {
  return `${u.first_name} ${u.last_name || ""}`.trim();
}

// Name snapshot on events. Checkpoints by drivers read "คนขับ: name" (prototype).
function actorName(user, { checkpoint = false } = {}) {
  return (checkpoint && user.role_code === "DRIVER" ? "คนขับ: " : "") + fullName(user);
}

// "48.00" -> "48", "20.50" -> "20.5"
function formatQty(q) {
  return String(Number(q));
}

// DECIMAL(12,2) values compared in hundredths, never as floats.
function cents(q) {
  return Math.round(Number(q) * 100);
}

function isOverdue(s, today = bangkokToday()) {
  return MOVING.includes(s.status) && !!s.due_date && String(s.due_date).slice(0, 10) < today;
}

module.exports = { SHIPMENT_READ, canOpenShipment, OPEN, MOVING, FINISHED, STATUSES, ACTIONS, actionError, assertAction, allowedActions, fullName, actorName, formatQty, cents, isOverdue, bangkokToday };
