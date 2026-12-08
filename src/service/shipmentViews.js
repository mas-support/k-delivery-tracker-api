// The API shapes of shipments (list rows, detail, items, events,
// attachments). Rows come from models/shipments/shipmentModels.js.
const shipmentModels = require("../models/shipments/shipmentModels");
const attachmentModels = require("../models/shipments/attachmentModels");
const emailOutboxModels = require("../models/email/emailOutboxModels");
const recipientModels = require("../models/shipments/recipientModels");
const { formatQty, isOverdue } = require("./shipmentRules");
const { bangkokToday } = require("./bangkokTime");

function itemDto(r) {
  return {
    id: r.item_id,
    lineNo: r.line_no,
    itemName: r.item_name,
    quantity: Number(r.quantity),
    unit: r.unit,
    usageLocation: r.usage_location,
    note: r.note,
    receivedQty: r.received_qty == null ? null : Number(r.received_qty),
  };
}

// A related shipment as people read it: its number once shipped, else the draft id.
const refLabel = (id, trackingNo) => trackingNo || `ฉบับร่าง #${id}`;

function summarize(items) {
  return items.map((i) => `${i.item_name} ${formatQty(i.quantity)} ${i.unit}`).join(" · ");
}

// The list's items column: the first 3 as "name qty unit" (the app adds
// "และอีก N รายการ" from itemCount).
function preview(items) {
  return [...items].sort((a, b) => a.line_no - b.line_no).slice(0, 3).map((i) => `${i.item_name} ${formatQty(i.quantity)} ${i.unit}`);
}

const ref = (code, name) => ({ code, name });

function headerDto(r, today) {
  return {
    id: r.shipment_id,
    trackingNo: r.tracking_no,
    status: r.status,
    origin: ref(r.origin_property_code, r.origin_name),
    dest: ref(r.dest_property_code, r.dest_name),
    senderDepartment: r.sender_department_id ? { id: r.sender_department_id, name: r.sender_department_name } : null,
    senderName: r.sender_name,
    senderUserId: r.sender_user_id,
    receiverDepartment: r.receiver_department_id ? { id: r.receiver_department_id, name: r.receiver_department_name } : null,
    receiverName: r.receiver_name,
    priority: r.priority,
    isFragile: Number(r.is_fragile) === 1,
    boxCount: r.box_count == null ? null : Number(r.box_count),
    splitFrom: r.split_from_shipment_id
      ? { id: r.split_from_shipment_id, trackingNo: r.split_from_tracking_no || null, label: refLabel(r.split_from_shipment_id, r.split_from_tracking_no) }
      : null,
    dueDate: r.due_date,
    isOverdue: isOverdue(r, today),
    createdAt: r.created_at,
    shippedAt: r.shipped_at,
    completedAt: r.completed_at,
    hasDocument: Number(r.has_document) === 1,
  };
}

function listDto(r, items, actions, today = bangkokToday()) {
  return { ...headerDto(r, today), itemCount: items.length, itemSummary: summarize(items), itemPreview: preview(items), actions };
}

function eventDto(e) {
  return {
    id: e.event_id,
    type: e.event_type,
    statusAfter: e.status_after,
    propertyCode: e.property_code,
    locationText: e.location_text,
    userId: e.user_id,
    actorName: e.actor_name,
    note: e.note,
    createdAt: e.created_at,
  };
}

function attachmentDto(a) {
  return {
    id: a.attachment_id,
    kind: a.kind,
    itemId: a.item_id,
    eventId: a.event_id,
    fileName: a.file_name,
    mimeType: a.mime_type,
    sizeBytes: a.size_bytes,
    uploadedAt: a.uploaded_at,
    uploadedByName: a.uploaded_by_name || null,
    url: `/api/attachments/${a.attachment_id}`,
  };
}

// The shipment's PDF (served by GET /api/shipments/:id/document).
function documentDto(a) {
  return {
    id: a.attachment_id, fileName: a.file_name, sizeBytes: a.size_bytes, uploadedAt: a.uploaded_at,
    uploadedByName: a.uploaded_by_name || null, url: `/api/shipments/${a.shipment_id}/document`,
  };
}

// A shipment email (email_outbox row).
function emailDto(r) {
  const list = (t) => (t ? t.split(", ") : []);
  return {
    id: r.email_id, trigger: r.trigger_event, status: r.status, attempts: r.attempts, lastError: r.last_error,
    from: { name: r.from_name, email: r.from_email }, replyTo: r.reply_to, to: list(r.to_emails), cc: list(r.cc_emails),
    subject: r.subject, createdAt: r.created_at, sentAt: r.sent_at,
  };
}

// A saved email recipient (the form's list).
function recipientDto(r) {
  return { kind: r.kind, email: r.email, displayName: r.display_name, userId: r.user_id };
}

// List rows (with their items) -> list DTOs; actionsOf(row) gives `actions`.
async function listRows(rows, actionsOf, conn, today = bangkokToday()) {
  const items = await shipmentModels.getItemsDB(rows.map((r) => r.shipment_id), conn);
  return rows.map((r) => listDto(r, items.filter((i) => i.shipment_id === r.shipment_id), actionsOf(r), today));
}

// Full detail (the PDF, if any, as `document`). Receive / return photos
// and signatures show once their event links them; until then they are
// pending uploads of an unfinished form.
async function detail(conn, shipmentId, actionsOf) {
  const r = await shipmentModels.getShipmentViewDB(shipmentId, conn);
  if (!r) return null;
  const items = await shipmentModels.getItemsDB([shipmentId], conn);
  const events = await shipmentModels.getEventsDB(shipmentId, conn);
  const attachments = await shipmentModels.getDetailAttachmentsDB(shipmentId, conn);
  const [document] = await attachmentModels.getDocumentsDB(shipmentId, conn);
  const splits = await shipmentModels.getSplitsDB(shipmentId, conn);
  const emails = await emailOutboxModels.getShipmentEmailsDB(shipmentId, conn);
  const recipients = await recipientModels.getRecipientsDB(shipmentId, conn);
  return {
    ...headerDto(r, bangkokToday()),
    note: r.note,
    returnReason: r.return_reason_code ? { code: r.return_reason_code, name: r.return_reason_name, text: r.return_reason_text } : null,
    receivedAt: r.received_at,
    receivedBy: r.received_by ? { id: r.received_by, name: r.received_by_name } : null,
    returnRequestedAt: r.return_requested_at,
    returnedAt: r.returned_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason || null,
    cancelledBy: r.cancelled_by ? { id: r.cancelled_by, name: r.cancelled_by_name } : null,
    updatedAt: r.updated_at,
    itemCount: items.length,
    itemSummary: summarize(items),
    splits: splits.map((x) => ({ id: x.shipment_id, trackingNo: x.tracking_no, status: x.status, boxCount: x.box_count == null ? null : Number(x.box_count), label: refLabel(x.shipment_id, x.tracking_no) })),
    items: items.map(itemDto),
    events: events.map(eventDto),
    attachments: attachments.map(attachmentDto),
    document: document ? documentDto(document) : null,
    emails: emails.map(emailDto),
    emailRecipients: recipients.map(recipientDto),
    actions: actionsOf(r),
  };
}

module.exports = { refLabel, emailDto, itemDto, summarize, preview, listDto, eventDto, attachmentDto, listRows, detail };
