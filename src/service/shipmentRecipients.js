// Who gets a shipment's email: the saved list (shipment_email_recipients,
// reviewed on the create / edit form) or, until one is saved, the defaults.
//
// Defaults of (destination, receiver department):
//   To = active users at the destination desk in that department with an
//        email; CC = the destination's default_email.
//   No such users (or no department) -> To = default_email, no CC.
//   Addresses de-duplicated case-insensitively; never in both To and CC.
//
// A shipment with no saved rows gets the defaults saved when its first email
// is written (a draft at ship; one shipped before the list existed at its
// next email). Shipping needs an address in To (EMAIL_TO_REQUIRED).
const config = require("../config/env");
const outbox = require("../models/email/emailOutboxModels");
const recipientModels = require("../models/shipments/recipientModels");
const shipmentModels = require("../models/shipments/shipmentModels");
const { badRequest } = require("./appErrors");

const MAX_EMAIL = 191; // shipment_email_recipients.email
const TO_REQUIRED = "ต้องมีอีเมลในช่องถึงอย่างน้อย 1 อีเมล";

const toRequired = () => badRequest("EMAIL_TO_REQUIRED", TO_REQUIRED);
const usable = (a) => a.length <= MAX_EMAIL && config.EMAIL_RE.test(a);
const hasTo = (list) => list.some((r) => r.kind === "TO");

function uniqueBy(list, keyOf) {
  const seen = new Set();
  return list.filter((x) => {
    const key = keyOf(x).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// "a@x.com; B@y.com, a@x.com" -> ["a@x.com", "B@y.com"] (case-insensitive unique).
function splitAddresses(text) {
  return uniqueBy(String(text || "").split(/[,;]/).map((a) => a.trim()).filter(Boolean), (a) => a);
}

// { to, cc } lists of { email, displayName } for a shipment row
// (dest_property_code, receiver_department_id).
async function defaultRecipients(conn, s) {
  const users = s.receiver_department_id ? await outbox.getDepartmentRecipientsDB(s.dest_property_code, s.receiver_department_id, conn) : [];
  const shared = splitAddresses(await outbox.getPropertyDefaultEmailDB(s.dest_property_code, conn)).filter(usable).map((email) => ({ email, displayName: null }));
  const named = users.map((u) => ({ email: u.email.trim(), displayName: u.display_name || null })).filter((r) => usable(r.email));
  const to = uniqueBy(named, (r) => r.email);
  if (!to.length) return { to: shared, cc: [] };
  const inTo = new Set(to.map((r) => r.email.toLowerCase()));
  return { to, cc: shared.filter((r) => !inTo.has(r.email.toLowerCase())) };
}

// To first, then CC; an address listed twice stays once, in To if it is there.
function normalizeList(list) {
  const ordered = [...list.filter((r) => r.kind === "TO"), ...list.filter((r) => r.kind !== "TO")];
  return uniqueBy(ordered.map((r) => ({ ...r, email: r.email.trim() })), (r) => r.email);
}

const listKey = (list) => list.map((r) => `${r.kind} ${r.email.toLowerCase()}`).sort().join("\n");

// Replaces the saved list. A name marks an address picked from the users: the
// name and user_id saved are the user's own, so a client cannot label an
// address with someone else's name. Any other address keeps neither.
async function saveRecipients(conn, shipmentId, list) {
  const clean = normalizeList(list);
  const users = await recipientModels.getActiveUsersByEmailDB(clean.filter((r) => r.displayName).map((r) => r.email), conn);
  const byEmail = new Map([...users].reverse().map((u) => [u.email.toLowerCase(), u]));
  const rows = clean.map((r, i) => {
    const user = r.displayName ? byEmail.get(r.email.toLowerCase()) : null;
    return { kind: r.kind, email: r.email, display_name: user ? user.display_name.slice(0, 150) : null, user_id: user ? user.user_id : null, sort_order: i };
  });
  await recipientModels.replaceRecipientsDB(shipmentId, rows, conn);
}

// { to, cc } addresses for an email of this shipment row: the saved list, or
// the defaults, saved now.
async function recipientsForEmail(conn, s) {
  let rows = await recipientModels.getRecipientsDB(s.shipment_id, conn);
  if (!rows.length) {
    const d = await defaultRecipients(conn, s);
    await saveRecipients(conn, s.shipment_id, [...d.to.map((r) => ({ ...r, kind: "TO" })), ...d.cc.map((r) => ({ ...r, kind: "CC" }))]);
    rows = await recipientModels.getRecipientsDB(s.shipment_id, conn);
  }
  const of = (kind) => rows.filter((r) => r.kind === kind).map((r) => r.email);
  return { to: of("TO"), cc: of("CC") };
}

// A list sent with ship=true is what the user reviewed: without To it is
// refused, never swapped for the defaults. (No list at all: see recipientsForEmail.)
function assertShipList(body) {
  if (body.ship && body.recipients && !hasTo(body.recipients)) throw toRequired();
}

// The list part of an edit (PUT), after the header is written (`s`: the row
// before, `header`: the new columns). Returns whether the list changed.
//  - No list sent: kept, unless the destination or department changed; it was
//    for the old place, so it goes and the next email computes the defaults.
//  - Drafts may be saved with an empty list. A shipped shipment keeps its To,
//    except one that never had a list (shipped before the list, nobody to
//    email): it stays editable with none.
async function applyEdit(conn, s, header, body) {
  const before = await recipientModels.getRecipientsDB(s.shipment_id, conn);
  if (!body.recipients) {
    const moved = header.dest_property_code !== s.dest_property_code || Number(header.receiver_department_id || 0) !== Number(s.receiver_department_id || 0);
    if (moved && before.length) await recipientModels.deleteRecipientsDB(s.shipment_id, conn);
    return false;
  }
  assertShipList(body);
  const list = normalizeList(body.recipients);
  if (s.status !== "DRAFT" && !hasTo(list) && (list.length || before.length)) throw toRequired();
  if (listKey(list) === listKey(before)) return false;
  await saveRecipients(conn, s.shipment_id, list);
  await shipmentModels.touchShipmentDB(s.shipment_id, s.updated_at, conn);
  return true;
}

module.exports = { toRequired, splitAddresses, defaultRecipients, normalizeList, saveRecipients, recipientsForEmail, assertShipList, applyEdit };
