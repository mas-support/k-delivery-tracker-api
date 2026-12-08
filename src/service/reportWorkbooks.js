// Excel sheets of the reports export (like e-assets-api expenseWorkbooks.js):
// sheet definitions per section, from the data of service/reports.js.
const { bangkokToday } = require("./bangkokTime");

const SECTIONS = ["volume", "transit", "returns", "partial", "overdue", "status"];

const STATUS_TH = { DRAFT: "ฉบับร่าง", SHIPPED: "ส่งออกแล้ว", IN_TRANSIT: "อยู่ระหว่างขนส่ง", RECEIVED: "รับของแล้ว", PARTIAL: "รับไม่ครบ", RETURNING: "กำลังตีกลับ", RETURNED: "รับคืนแล้ว", CANCELLED: "ยกเลิก" };

function sheetsOf(data, which) {
  const r = data.range;
  const span = `${r.from} ถึง ${r.to}`;
  const route = (x) => ({ ...x, route: `${x.origin} → ${x.dest}` });
  const defs = {
    volume: {
      name: "ปริมาณตามเส้นทาง", title: `ปริมาณการส่งตามเส้นทาง (ส่งออก ${span}) รวม ${data.volume.total} รายการ`,
      columns: [{ header: "ต้นทาง", key: "origin", width: 10 }, { header: "ชื่อต้นทาง", key: "originName", width: 28 }, { header: "ปลายทาง", key: "dest", width: 10 }, { header: "ชื่อปลายทาง", key: "destName", width: 28 }, { header: "จำนวน", key: "count", width: 10 }, { header: "ด่วน", key: "urgent", width: 8 }, { header: "ของแตกง่าย", key: "fragile", width: 12 }],
      rows: data.volume.rows,
    },
    transit: {
      name: "เวลาขนส่งเฉลี่ย", title: `เวลาขนส่งเฉลี่ย (ส่งออก ${span}) ทั้งหมด ${data.transit.avgHours ?? "-"} ชั่วโมง จาก ${data.transit.count} รายการ`,
      columns: [{ header: "เส้นทาง", key: "route", width: 14 }, { header: "ปลายทาง", key: "destName", width: 28 }, { header: "รายการที่รับแล้ว", key: "count", width: 16 }, { header: "เฉลี่ย (ชม.)", key: "avgHours", width: 12, format: "0.0" }, { header: "เร็วสุด (ชม.)", key: "minHours", width: 12, format: "0.0" }, { header: "ช้าสุด (ชม.)", key: "maxHours", width: 12, format: "0.0" }],
      rows: data.transit.rows.map(route),
    },
    returns: {
      name: "อัตราการตีกลับ", title: `อัตราการตีกลับ (ส่งออก ${span}): ${data.returns.returned} จาก ${data.returns.shipped} รายการ = ${data.returns.ratePct}%`,
      columns: [{ header: "รหัสเหตุผล", key: "code", width: 18 }, { header: "เหตุผล", key: "name", width: 34 }, { header: "จำนวน", key: "count", width: 10 }],
      rows: data.returns.byReason,
    },
    partial: {
      name: "รับไม่ครบและเสียหาย", title: `รับไม่ครบ ${data.partialDamaged.partial} รายการ · มีรูปความเสียหาย ${data.partialDamaged.damaged} รายการ (ส่งออก ${span})`,
      columns: [{ header: "เลขพัสดุ", key: "trackingNo", width: 20 }, { header: "เส้นทาง", key: "route", width: 14 }, { header: "ผู้รับ", key: "receiverName", width: 22 }, { header: "รับเมื่อ", key: "receivedAt", width: 20 }, { header: "รับไม่ครบ", key: "partialText", width: 10 }, { header: "รูปความเสียหาย", key: "damagePhotos", width: 14 }, { header: "บันทึกการรับ", key: "note", width: 50 }],
      rows: data.partialDamaged.rows.map((x) => ({ ...route(x), partialText: x.partial ? "ใช่" : "" })),
    },
    overdue: {
      name: "เกินกำหนดตอนนี้", title: `เกินกำหนดส่ง ณ ${bangkokToday()}: ${data.overdue.count} รายการ`,
      columns: [{ header: "เลขพัสดุ", key: "trackingNo", width: 20 }, { header: "เส้นทาง", key: "route", width: 14 }, { header: "ผู้รับ", key: "receiverName", width: 22 }, { header: "สถานะ", key: "statusText", width: 16 }, { header: "กำหนดถึง", key: "dueDate", width: 12 }, { header: "เกินมา (วัน)", key: "daysLate", width: 12 }, { header: "ด่วน", key: "urgentText", width: 8 }],
      rows: data.overdue.rows.map((x) => ({ ...route(x), statusText: STATUS_TH[x.status], urgentText: x.priority === "URGENT" ? "ด่วน" : "" })),
    },
    status: {
      name: "จำนวนตามสถานะ", title: `จำนวนตามสถานะ (สร้าง ${span}) รวม ${data.status.total} รายการ`,
      columns: [{ header: "สถานะ", key: "statusText", width: 20 }, { header: "รหัส", key: "status", width: 14 }, { header: "จำนวน", key: "count", width: 10 }],
      rows: data.status.rows.map((x) => ({ ...x, statusText: STATUS_TH[x.status] })),
    },
  };
  return which === "all" ? SECTIONS.map((k) => defs[k]) : [defs[which]];
}

module.exports = { SECTIONS, sheetsOf };
