const { query, queryOne } = require("../query");
const { VIEW_COLUMNS, VIEW_FROM } = require("./shipmentModels");

// "ประวัติของฉัน": the shipments a user created or shipped, and the events in
// which the user received or took back a shipment. Active database only.

const RECEIVE_EVENTS = ["RECEIVED", "PARTIAL_RECEIVED", "RETURNED"];

// The ส่งออก tab's date: when it was shipped; a draft, or a shipment cancelled
// before shipping, has only its created time.
const SENT_AT = "COALESCE(s.shipped_at, s.created_at)";

// The ส่งออก tab on shipments aliased `s`: { sql, params }.
function sentClause(userId) {
  return {
    sql: "(s.created_by = ? OR EXISTS (SELECT 1 FROM shipment_events hs WHERE hs.shipment_id = s.shipment_id AND hs.user_id = ? AND hs.event_type = 'SHIPPED'))",
    params: [userId, userId],
  };
}

// The รับของ tab: one row per event; `w` is a where() on the VIEW_FROM aliases and `he`.
const RECEIVED_FROM = `${VIEW_FROM} JOIN shipment_events he ON he.shipment_id = s.shipment_id`;

async function countReceivedDB(w) {
  const row = await queryOne(`SELECT COUNT(*) AS total ${RECEIVED_FROM} ${w.sql}`, w.params);
  return Number(row.total);
}

async function getReceivedDB(w, { limit, offset }) {
  return query(
    `SELECT ${VIEW_COLUMNS}, he.event_id AS history_event_id, he.event_type AS history_event_type, he.created_at AS history_event_at
       ${RECEIVED_FROM} ${w.sql}
      ORDER BY he.created_at DESC, he.event_id DESC LIMIT ? OFFSET ?`,
    [...w.params, limit, offset]
  );
}

// Whether the shipment is in the user's history (either tab).
async function isInHistoryDB(userId, shipmentId) {
  const row = await queryOne(
    `SELECT 1 AS found FROM shipments s
      WHERE s.shipment_id = ? AND (s.created_by = ? OR EXISTS (
        SELECT 1 FROM shipment_events e WHERE e.shipment_id = s.shipment_id AND e.user_id = ? AND e.event_type IN (?)))
      LIMIT 1`,
    [shipmentId, userId, userId, ["SHIPPED", ...RECEIVE_EVENTS]]
  );
  return !!row;
}

module.exports = { RECEIVE_EVENTS, SENT_AT, sentClause, countReceivedDB, getReceivedDB, isInHistoryDB };
