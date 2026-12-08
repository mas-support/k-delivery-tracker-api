// "ใบสำคัญส่งของและเอกสาร" — the one mapping from a shipment detail
// (service/shipmentViews.js) to the printed document's fields. The app
// places the values (k-express-app/src/print/ShipmentSheet.jsx: A4
// portrait, 15 rows per page, title / header block / table head / footer on
// every page), lets the user edit them (never saved) and prints in the
// browser. The shipment email's item table uses the same columns.
const { thaiDate, qty, itemRemark } = require("./thaiText");

// The table columns, in paper order (key, header).
const COLUMNS = [
  ["no", "ลำดับที่"],
  ["item", "รายการ"],
  ["qty", "จำนวน"],
  ["from", "จาก"],
  ["to", "ถึง"],
  ["sign", "ลายเซ็น"],
  ["remark", "หมายเหตุ"],
];

const place = (p) => `${p.code} — ${p.name}`;

// One item row; `no` is the line number (1, 2, …).
const itemRow = (d, it, no) => ({
  type: "item", no, item: it.itemName, qty: `${qty(it.quantity)} ${it.unit}`, from: d.senderName, to: d.receiverName, sign: "", remark: itemRemark(it),
});

// The document of a shipped shipment: header values, table rows (items,
// then the shipment note as one "* …" row), the split lines of the footer,
// and the cancel mark. Cancelled split children are not listed (the
// detail's `splits` leaves them out).
function documentOf(d) {
  if (!d.trackingNo) throw new Error("Only shipped shipments have a document");
  const rows = d.items.map((it, i) => itemRow(d, it, i + 1));
  if (d.note) rows.push({ type: "note", text: `* ${d.note}` });
  const split = [];
  if (d.splitFrom) split.push(`แยกจาก ${d.splitFrom.label}`);
  if (d.splits && d.splits.length) split.push(`มีฉบับแยก ${d.splits.map((x) => `${x.label}${x.boxCount == null ? "" : ` (${x.boxCount} กล่อง)`}`).join(", ")}`);
  return {
    id: d.id,
    trackingNo: d.trackingNo,
    status: d.status,
    head: { origin: place(d.origin), dest: place(d.dest), trackingNo: d.trackingNo, date: thaiDate(d.shippedAt), boxes: d.boxCount == null ? "" : `${d.boxCount} กล่อง` },
    rows,
    split,
    cancelled: d.status === "CANCELLED" ? { at: thaiDate(d.cancelledAt), reason: d.cancelReason || "" } : null,
  };
}

module.exports = { COLUMNS, itemRow, documentOf };
