const announcementModels = require("../../models/admin/announcementModels");
const v = require("../../validations/adminValidation");
const { validateBody, validationFailed, parseListQuery, listMeta, parseId } = require("../../validations/common");
const { notFound } = require("../../service/appErrors");
const announcements = require("../../service/announcements");

// "ประกาศทางอีเมล" (ADMIN only).

function listDto(r) {
  return {
    id: r.announcement_id, subject: r.subject, sentBy: { id: r.sent_by, name: r.sent_by_name }, recipientCount: r.recipient_count, createdAt: r.created_at,
    email: r.email_status ? { status: r.email_status, attempts: r.email_attempts, lastError: r.email_error, sentAt: r.email_sent_at } : null,
  };
}

// GET /api/admin/announcements/recipients — the picker's addresses.
async function getRecipients(req, res, next) {
  try {
    return res.status(200).json({ result: await announcements.candidates() });
  } catch (err) {
    return next(err);
  }
}

// GET /api/admin/announcements
async function getAnnouncements(req, res, next) {
  try {
    const { value: q, errors } = parseListQuery(req.query, { sortable: v.ANNOUNCEMENT_SORTABLE, defaultSort: "createdAt", extra: v.announcementListExtra });
    if (errors) return next(validationFailed(errors));
    const total = await announcementModels.countAnnouncementsDB();
    const rows = await announcementModels.getAnnouncementsDB({ sortColumn: q.sortColumn, order: q.order, limit: q.pageSize, offset: q.offset });
    return res.status(200).json({ result: rows.map(listDto), meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

async function detail(id) {
  const r = id ? await announcementModels.getAnnouncementDB(id) : null;
  if (!r) throw notFound("ANNOUNCEMENT_NOT_FOUND", "Announcement not found");
  return { ...listDto(r), body: r.body, recipients: r.recipient_emails.split(", ") };
}

// GET /api/admin/announcements/:id
async function getAnnouncement(req, res, next) {
  try {
    return res.status(200).json({ result: await detail(parseId(req.params.id)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/admin/announcements { subject, body, recipients } — queues one email.
async function createAnnouncement(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.announcementSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const id = await announcements.create(req.auth.user, body);
    return res.status(201).json({ result: await detail(id) });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getRecipients, getAnnouncements, getAnnouncement, createAnnouncement };
