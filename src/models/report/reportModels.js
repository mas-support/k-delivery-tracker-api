const { query, queryOne } = require("../query");

// Report queries (menu "reports"). `vis` is the shipment visibility clause on
// `s` (service/propertyScope.js visibleClause); `range` is { from, to }.
//   volume, transit, returns, partial/damaged: shipments SHIPPED in the range
//   status: shipments CREATED in the range; overdue: now, no range.
// Cancelled shipments count only in the status breakdown (their own row).

function shippedIn(vis, { from, to }) {
  return {
    sql: `${vis.sql} AND s.status <> 'CANCELLED' AND s.shipped_at IS NOT NULL AND s.shipped_at >= ? AND s.shipped_at < DATE_ADD(?, INTERVAL 1 DAY)`,
    params: [...vis.params, `${from} 00:00:00`, to],
  };
}

const NAMES = `JOIN properties po ON po.property_code = s.origin_property_code
  JOIN properties pd ON pd.property_code = s.dest_property_code`;

const ROUTE_COLUMNS = `s.origin_property_code AS origin, s.dest_property_code AS dest, po.property_name AS originName, pd.property_name AS destName`;
const ROUTE_GROUP = "GROUP BY s.origin_property_code, s.dest_property_code, po.property_name, pd.property_name";

async function getVolumeDB(vis, range) {
  const w = shippedIn(vis, range);
  return query(
    `SELECT ${ROUTE_COLUMNS}, COUNT(*) AS count, SUM(s.priority = 'URGENT') AS urgent, SUM(s.is_fragile = 1) AS fragile
       FROM shipments s ${NAMES} WHERE ${w.sql} ${ROUTE_GROUP}
      ORDER BY count DESC, s.origin_property_code, s.dest_property_code`,
    w.params
  );
}

// Hours from shipped_at to received_at, for receipts (RECEIVED / PARTIAL).
const HOURS = "TIMESTAMPDIFF(MINUTE, s.shipped_at, s.received_at) / 60";
const RECEIVED = "s.status IN ('RECEIVED','PARTIAL') AND s.received_at IS NOT NULL";

async function getTransitByRouteDB(vis, range) {
  const w = shippedIn(vis, range);
  return query(
    `SELECT ${ROUTE_COLUMNS}, COUNT(*) AS count, AVG(${HOURS}) AS avgHours, MIN(${HOURS}) AS minHours, MAX(${HOURS}) AS maxHours
       FROM shipments s ${NAMES} WHERE ${w.sql} AND ${RECEIVED} ${ROUTE_GROUP}
      ORDER BY s.origin_property_code, s.dest_property_code`,
    w.params
  );
}

async function getTransitTotalDB(vis, range) {
  const w = shippedIn(vis, range);
  return queryOne(`SELECT COUNT(*) AS count, AVG(${HOURS}) AS avgHours FROM shipments s WHERE ${w.sql} AND ${RECEIVED}`, w.params);
}

async function countShippedDB(vis, range) {
  const w = shippedIn(vis, range);
  const row = await queryOne(`SELECT COUNT(*) AS shipped FROM shipments s WHERE ${w.sql}`, w.params);
  return Number(row.shipped);
}

// Returned = a return was requested (RETURNING or RETURNED).
async function getReturnsByReasonDB(vis, range) {
  const w = shippedIn(vis, range);
  return query(
    `SELECT s.return_reason_code AS code, rr.reason_name AS name, COUNT(*) AS count
       FROM shipments s LEFT JOIN return_reasons rr ON rr.reason_code = s.return_reason_code
      WHERE ${w.sql} AND s.return_requested_at IS NOT NULL
      GROUP BY s.return_reason_code, rr.reason_name
      ORDER BY count DESC, s.return_reason_code`,
    w.params
  );
}

// Receipts that were short (PARTIAL) or came with damage photos.
async function getPartialDamagedDB(vis, range) {
  const damage = "(SELECT COUNT(*) FROM shipment_attachments a WHERE a.shipment_id = s.shipment_id AND a.kind = 'DAMAGE_PHOTO' AND a.event_id IS NOT NULL)";
  const w = shippedIn(vis, range);
  return query(
    `SELECT s.shipment_id AS id, s.tracking_no AS trackingNo, s.origin_property_code AS origin, s.dest_property_code AS dest, pd.property_name AS destName,
            s.receiver_name AS receiverName, s.received_at AS receivedAt, s.status, ${damage} AS damagePhotos,
            (SELECT e.note FROM shipment_events e WHERE e.shipment_id = s.shipment_id AND e.event_type IN ('RECEIVED','PARTIAL_RECEIVED') ORDER BY e.event_id DESC LIMIT 1) AS note
       FROM shipments s ${NAMES}
      WHERE ${w.sql} AND s.status IN ('RECEIVED','PARTIAL') AND (s.status = 'PARTIAL' OR ${damage} > 0)
      ORDER BY s.received_at DESC`,
    w.params
  );
}

async function getOverdueDB(vis, today) {
  return query(
    `SELECT s.shipment_id AS id, s.tracking_no AS trackingNo, s.origin_property_code AS origin, s.dest_property_code AS dest, pd.property_name AS destName,
            s.receiver_name AS receiverName, s.status, s.due_date AS dueDate, s.priority, DATEDIFF(?, s.due_date) AS daysLate
       FROM shipments s ${NAMES}
      WHERE ${vis.sql} AND s.status IN ('SHIPPED','IN_TRANSIT') AND s.due_date < ?
      ORDER BY s.due_date, s.shipment_id`,
    [today, ...vis.params, today]
  );
}

async function countByStatusDB(vis, { from, to }) {
  return query(
    `SELECT s.status, COUNT(*) AS count FROM shipments s
      WHERE ${vis.sql} AND s.created_at >= ? AND s.created_at < DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY s.status`,
    [...vis.params, `${from} 00:00:00`, to]
  );
}

module.exports = {
  getVolumeDB,
  getTransitByRouteDB,
  getTransitTotalDB,
  countShippedDB,
  getReturnsByReasonDB,
  getPartialDamagedDB,
  getOverdueDB,
  countByStatusDB,
};
