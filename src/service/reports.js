// Reports (menu "reports", view only), within the user's access scope (the
// shipment visibility rule) and a date range. The SQL is in
// models/report/reportModels.js; this shapes the sections. The Excel export
// (service/reportWorkbooks.js) uses the same data.
const reportModels = require("../models/report/reportModels");
const { visibleClause } = require("./propertyScope");
const { bangkokToday } = require("./bangkokTime");

const STATUSES = ["DRAFT", "SHIPPED", "IN_TRANSIT", "RECEIVED", "PARTIAL", "RETURNING", "RETURNED", "CANCELLED"];

const r1 = (v) => (v == null ? null : Math.round(Number(v) * 10) / 10);

async function volume(vis, range) {
  const rows = await reportModels.getVolumeDB(vis, range);
  const out = rows.map((r) => ({ ...r, count: Number(r.count), urgent: Number(r.urgent), fragile: Number(r.fragile) }));
  return { total: out.reduce((n, r) => n + r.count, 0), rows: out };
}

async function transit(vis, range) {
  const [rows, all] = await Promise.all([reportModels.getTransitByRouteDB(vis, range), reportModels.getTransitTotalDB(vis, range)]);
  return {
    count: Number(all.count),
    avgHours: r1(all.avgHours),
    rows: rows.map((r) => ({ ...r, count: Number(r.count), avgHours: r1(r.avgHours), minHours: r1(r.minHours), maxHours: r1(r.maxHours) })),
  };
}

async function returns(vis, range) {
  const [shipped, byReason] = await Promise.all([reportModels.countShippedDB(vis, range), reportModels.getReturnsByReasonDB(vis, range)]);
  const returned = byReason.reduce((n, r) => n + Number(r.count), 0);
  return {
    shipped,
    returned,
    ratePct: shipped ? Math.round((returned / shipped) * 1000) / 10 : 0,
    byReason: byReason.map((r) => ({ code: r.code, name: r.name, count: Number(r.count) })),
  };
}

async function partialDamaged(vis, range) {
  const rows = await reportModels.getPartialDamagedDB(vis, range);
  const out = rows.map((r) => ({ ...r, damagePhotos: Number(r.damagePhotos), partial: r.status === "PARTIAL" }));
  return { partial: out.filter((r) => r.partial).length, damaged: out.filter((r) => r.damagePhotos > 0).length, rows: out };
}

async function overdue(vis) {
  const rows = await reportModels.getOverdueDB(vis, bangkokToday());
  return { count: rows.length, rows: rows.map((r) => ({ ...r, daysLate: Number(r.daysLate) })) };
}

async function byStatus(vis, range) {
  const rows = await reportModels.countByStatusDB(vis, range);
  const map = Object.fromEntries(rows.map((r) => [r.status, Number(r.count)]));
  const out = STATUSES.map((status) => ({ status, count: map[status] || 0 }));
  return { total: out.reduce((n, r) => n + r.count, 0), rows: out };
}

// Every section for the scope and range.
async function all(scope, range) {
  const vis = visibleClause(scope);
  const [v, t, r, p, o, s] = await Promise.all([volume(vis, range), transit(vis, range), returns(vis, range), partialDamaged(vis, range), overdue(vis), byStatus(vis, range)]);
  return { range, volume: v, transit: t, returns: r, partialDamaged: p, overdue: o, status: s };
}

module.exports = { STATUSES, all };
