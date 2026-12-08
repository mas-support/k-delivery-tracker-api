const shipmentModels = require("../../models/shipments/shipmentModels");
const dashboardModels = require("../../models/home/dashboardModels");
const { loadScope, deskScope, visibleClause, outboundClause } = require("../../service/propertyScope");
const { where } = require("../../service/sqlText");
const rules = require("../../service/shipmentRules");
const views = require("../../service/shipmentViews");

const LIST_LIMIT = 8;
const NEWEST = "s.created_at DESC, s.shipment_id DESC";

// GET /api/dashboard/summary — the prototype dashboard, within the desk
// property only, plus the shipments the user created (not the access
// scope; row actions still use it): 4 tiles, incoming list, outgoing + returns list, latest 6 movements.
async function getDashboardSummary(req, res, next) {
  try {
    const scope = await loadScope(req);
    const desk = deskScope(req);
    const codes = [...desk.access];
    // Outgoing side: from the desk property, or created by the user; drafts by canManageShipment.
    const out = outboundClause(desk);
    const fromMe = [out.sql, out.params];
    const today = rules.bangkokToday();
    const vis = visibleClause(desk);

    const incoming = () => where().add("s.dest_property_code IN (?)", [codes]).add("s.status IN (?)", [rules.MOVING]);
    const outMoving = () => where().add(...fromMe).add("s.status IN (?)", [rules.MOVING]);
    const returning = () => where().add(...fromMe).add("s.status = 'RETURNING'");
    const overdue = () => where().add(vis.sql, vis.params).add("s.status IN (?)", [rules.MOVING]).add("s.due_date < ?", [today]);
    const outgoing = () => where().add(...fromMe).add("s.status IN (?)", [[...rules.MOVING, "RETURNING", "DRAFT"]]);

    const [incomingCount, outgoingCount, returningCount, overdueCount, outgoingTotal] = await Promise.all([
      shipmentModels.countShipmentViewsDB(incoming()),
      shipmentModels.countShipmentViewsDB(outMoving()),
      shipmentModels.countShipmentViewsDB(returning()),
      shipmentModels.countShipmentViewsDB(overdue()),
      shipmentModels.countShipmentViewsDB(outgoing()),
    ]);

    const actionsOf = (r) => rules.allowedActions(req.auth, scope, r);
    const incomingList = await views.listRows(await shipmentModels.getShipmentViewsDB(incoming(), { orderBy: NEWEST, limit: LIST_LIMIT }), actionsOf, null, today);
    const outgoingList = await views.listRows(await shipmentModels.getShipmentViewsDB(outgoing(), { orderBy: NEWEST, limit: LIST_LIMIT }), actionsOf, null, today);
    const events = await dashboardModels.getLatestMovementsDB(vis, 6);

    return res.status(200).json({
      result: {
        today,
        tiles: { incoming: incomingCount, outgoing: outgoingCount, returning: returningCount, overdue: overdueCount },
        incoming: { total: incomingCount, rows: incomingList },
        outgoing: { total: outgoingTotal, rows: outgoingList },
        movements: events.map((e) => ({ ...views.eventDto(e), shipmentId: e.shipment_id, trackingNo: e.tracking_no })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getDashboardSummary };
