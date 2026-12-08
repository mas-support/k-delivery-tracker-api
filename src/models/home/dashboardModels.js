const { query } = require("../query");

// The dashboard's own query; tiles and lists use the shipment views
// (models/shipments/shipmentModels.js).

// Latest events of visible shipments (`vis`: the visibility clause on s),
// cancelled ones left out.
async function getLatestMovementsDB(vis, limit) {
  return query(
    `SELECT e.*, s.tracking_no, s.status AS shipment_status
       FROM shipment_events e JOIN shipments s ON s.shipment_id = e.shipment_id
      WHERE ${vis.sql} AND s.status <> 'CANCELLED' ORDER BY e.created_at DESC, e.event_id DESC LIMIT ?`,
    [...vis.params, limit]
  );
}

module.exports = { getLatestMovementsDB };
