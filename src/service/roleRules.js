// Permission rules — the counterpart of e-assets-api's service/roleRules.js,
// keyed on the menu catalogue (menus.has_view / has_edit / has_cancel). The
// server is authoritative: every role and user-permission save goes through
// normalizePermissions, and the app mirrors the same rules
// (k-express-app src/lib/permissions.js).
//   - can_edit and can_cancel each imply can_view;
//   - a menu without a View column (has_view = 0, e.g. create) mirrors
//     can_edit into can_view, so can_view always means "may open the menu";
//   - a menu without an Edit / Cancel column never has that level
//     (only "outbound" has Cancel: cancelling shipped shipments);
//   - the ADMIN role is locked to every permission its menus allow.

const ADMIN_ROLE = "ADMIN";
const LEVELS = ["can_view", "can_edit", "can_cancel"];

// input: [{ menuKey, canView, canEdit, canCancel }] (missing menus = no access).
// Returns { menu_key: { can_view, can_edit, can_cancel } (0|1) } for every menu.
function normalizePermissions(menus, input) {
  const byKey = {};
  for (const p of input || []) byKey[p.menuKey] = p;
  const out = {};
  for (const m of menus) {
    const p = byKey[m.menu_key] || {};
    const edit = Number(m.has_edit) === 1 && p.canEdit ? 1 : 0;
    const cancel = Number(m.has_cancel) === 1 && p.canCancel ? 1 : 0;
    let view;
    if (Number(m.has_view) !== 1) view = edit;
    else view = p.canView || edit || cancel ? 1 : 0;
    out[m.menu_key] = { can_view: view, can_edit: edit, can_cancel: cancel };
  }
  return out;
}

function fullPermissions(menus) {
  const out = {};
  for (const m of menus) {
    const edit = Number(m.has_edit) === 1 ? 1 : 0;
    out[m.menu_key] = { can_view: Number(m.has_view) === 1 ? 1 : edit, can_edit: edit, can_cancel: Number(m.has_cancel) === 1 ? 1 : 0 };
  }
  return out;
}

function unknownMenus(menus, input) {
  const known = new Set(menus.map((m) => m.menu_key));
  return (input || []).map((p) => p.menuKey).filter((k) => !known.has(k));
}

function samePermissions(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const none = { can_view: 0, can_edit: 0, can_cancel: 0 };
  for (const k of keys) {
    const x = a[k] || none;
    const y = b[k] || none;
    if (LEVELS.some((l) => Number(x[l] || 0) !== Number(y[l] || 0))) return false;
  }
  return true;
}

function toList(map, menus) {
  return menus.map((m) => ({
    menuKey: m.menu_key,
    canView: Number(map[m.menu_key]?.can_view) === 1,
    canEdit: Number(map[m.menu_key]?.can_edit) === 1,
    canCancel: Number(map[m.menu_key]?.can_cancel) === 1,
  }));
}

// req.auth.permissions check: "view", "edit" or "cancel".
function hasPerm(auth, menu, level) {
  const p = auth && auth.permissions[menu];
  if (!p) return false;
  if (level === "edit") return Number(p.can_edit) === 1;
  if (level === "cancel") return Number(p.can_cancel) === 1;
  return Number(p.can_view) === 1;
}

module.exports = { ADMIN_ROLE, normalizePermissions, fullPermissions, unknownMenus, samePermissions, toList, hasPerm };
