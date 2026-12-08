// Thai wording shared by the printed document and the shipment email.

const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

// "2026-10-23" (or a datetime) -> "23 ต.ค. 2569" (Buddhist era); "" when empty.
function thaiDate(value) {
  if (!value) return "";
  const [y, m, d] = String(value).slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y + 543}`;
}

// 20.50 -> "20.5", 2.00 -> "2"
const qty = (n) => String(Number(n));

// HTML text / attribute escaping for anything users typed.
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// หมายเหตุ of an item: usage location first, then the item's note.
const itemRemark = (it) => [it.usageLocation, it.note].filter(Boolean).join(" · ");

// Titles a typed name may already start with (Thai and English).
const TITLES = ["คุณ", "นางสาว", "นาง", "นาย", "น.ส.", "ด.ช.", "ด.ญ.", "ดร.", "ศ.", "รศ.", "ผศ.", "นพ.", "พญ.", "ทพ.", "ทพญ.", "mr.", "mrs.", "ms.", "miss", "dr."];

// A person's name as the email addresses them: "คุณ" + name unless it
// already starts with a title; "" when empty.
function politeName(name) {
  const n = String(name ?? "").trim();
  if (!n) return "";
  return TITLES.some((t) => n.toLowerCase().startsWith(t)) ? n : `คุณ${n}`;
}

module.exports = { thaiDate, qty, esc, itemRemark, politeName };
