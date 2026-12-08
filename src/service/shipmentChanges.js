// The note of an UPDATED event: what an edit after shipping changed, in Thai,
// e.g. "จำนวนกล่อง 10 → 5; เพิ่มรายการ ผ้าม่าน 4 ผืน". Empty when nothing changed.
const { thaiDate, qty } = require("./thaiText");

const PRIORITY = { NORMAL: "ปกติ", URGENT: "ด่วน" };
const show = (v) => (v === null || v === undefined || v === "" ? "ไม่ระบุ" : String(v));
const same = (a, b) => (a ?? "") === (b ?? "");
const qtyText = (it) => `${qty(it.quantity)} ${it.unit}`;

// before: the shipments row; after: the header row about to be stored;
// deptName(id) -> name; beforeItems: shipment_items rows; afterItems: the
// request's items ({ itemId?, itemName, quantity, unit, usageLocation, note }).
function describeChanges({ before, after, beforeItems, afterItems, deptName }) {
  const out = [];
  const field = (label, a, b, fmt = show) => {
    if (!same(a, b)) out.push(`${label} ${fmt(a)} → ${fmt(b)}`);
  };
  const boxes = (v) => (v == null ? null : Number(v));
  field("จำนวนกล่อง", boxes(before.box_count), boxes(after.box_count));
  field("แผนกผู้ส่ง", before.sender_department_id && deptName(before.sender_department_id), after.sender_department_id && deptName(after.sender_department_id));
  field("ชื่อผู้ส่ง", before.sender_name, after.sender_name);
  field("แผนกผู้รับ", before.receiver_department_id && deptName(before.receiver_department_id), after.receiver_department_id && deptName(after.receiver_department_id));
  field("ชื่อผู้รับ", before.receiver_name, after.receiver_name);
  field("ความเร่งด่วน", PRIORITY[before.priority], PRIORITY[after.priority]);
  field("ของแตกง่าย", Number(before.is_fragile) ? "ใช่" : "ไม่", Number(after.is_fragile) ? "ใช่" : "ไม่");
  field("กำหนดถึง", before.due_date ? String(before.due_date).slice(0, 10) : null, after.due_date ? String(after.due_date).slice(0, 10) : null, (d) => (d ? thaiDate(d) : "ไม่ระบุ"));
  if (!same(before.note, after.note)) out.push(after.note ? "แก้หมายเหตุถึงผู้รับ" : "ลบหมายเหตุถึงผู้รับ");

  const byId = new Map(beforeItems.map((it) => [it.item_id, it]));
  const kept = new Set(afterItems.filter((it) => it.itemId).map((it) => it.itemId));
  for (const it of beforeItems) if (!kept.has(it.item_id)) out.push(`ลบรายการ ${it.item_name} ${qtyText({ quantity: it.quantity, unit: it.unit })}`);
  for (const it of afterItems) {
    if (!it.itemId) {
      out.push(`เพิ่มรายการ ${it.itemName} ${qtyText(it)}`);
      continue;
    }
    const old = byId.get(it.itemId);
    const sub = [];
    if (!same(old.item_name, it.itemName)) sub.push(`ชื่อ ${old.item_name} → ${it.itemName}`);
    if (Number(old.quantity) !== Number(it.quantity) || old.unit !== it.unit) sub.push(`จำนวน ${qtyText({ quantity: old.quantity, unit: old.unit })} → ${qtyText(it)}`);
    if (!same(old.usage_location, it.usageLocation || null)) sub.push(`สถานที่ใช้งาน ${show(old.usage_location)} → ${show(it.usageLocation)}`);
    if (!same(old.note, it.note || null)) sub.push(`หมายเหตุ ${show(old.note)} → ${show(it.note)}`);
    if (sub.length) out.push(`แก้รายการ ${old.item_name}: ${sub.join(", ")}`);
  }
  return out.join("; ");
}

module.exports = { describeChanges };
