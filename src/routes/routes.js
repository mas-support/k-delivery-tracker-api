const express = require("express");
const { authenticate, authenticateDuringMaintenance, authenticateForcedChange, requireAdmin, requirePermission, requireAnyPermission, requireSelfProfile, requireSelfProfileOrForcedChange, passwordRateLimit } = require("../middlewares/loginMiddleware");
const health = require("../controllers/system/healthControl");
const authentication = require("../controllers/auth/authenticationControl");
const authorization = require("../controllers/auth/authorizationControl");
const users = require("../controllers/users/userControl");
const profile = require("../controllers/users/profileControl");
const history = require("../controllers/shipments/historyControl");
const roles = require("../controllers/users/roleControl");
const property = require("../controllers/config/propertyControl");
const department = require("../controllers/config/departmentControl");
const unit = require("../controllers/config/unitControl");
const returnReason = require("../controllers/config/returnReasonControl");
const configResource = require("../controllers/config/configResourceControl");
const shipments = require("../controllers/shipments/shipmentControl");
const shipmentActions = require("../controllers/shipments/shipmentActionControl");
const attachments = require("../controllers/shipments/attachmentControl");
const documents = require("../controllers/shipments/documentControl");
const recipients = require("../controllers/shipments/recipientControl");
const pdfs = require("../controllers/shipments/pdfControl");
const emails = require("../controllers/settings/emailControl");
const dashboard = require("../controllers/home/dashboardControl");
const lookups = require("../controllers/shipments/lookupControl");
const notifications = require("../controllers/notifications/notificationControl");
const jobs = require("../controllers/settings/jobControl");
const archive = require("../controllers/settings/archiveControl");
const reports = require("../controllers/report/reportControl");
const maintenance = require("../controllers/admin/maintenanceControl");
const announcements = require("../controllers/admin/announcementControl");
const { actionForm, documentForm } = require("../middlewares/uploadMiddleware");
const { SHIPMENT_READ } = require("../service/shipmentRules");

const router = express.Router();

// ---- system -------------------------------------------------------------------
router.get("/health", health.getHealth);
router.get("/system/maintenance", maintenance.getStatus); // public: the app polls it

// ---- auth ---------------------------------------------------------------------
// Authentication. login / refresh / logout work from the refresh cookie and
// need no access token; change-password is the signed-in user's own.
router.post("/auth/login", passwordRateLimit, authentication.login);
router.post("/auth/refresh", authentication.refresh);
router.post("/auth/logout", authentication.logout);
router.post("/auth/change-password", passwordRateLimit, authenticateForcedChange, requireSelfProfileOrForcedChange, authentication.changePassword);

// The signed-in user and the menu catalogue.
router.get("/me", authenticateDuringMaintenance, authorization.getMe);
router.get("/menus", authenticate, authorization.getMenus);

// "ข้อมูลของฉัน" and "ประวัติของฉัน": every signed-in user, no menu permission;
// each answers for the caller's own account only.
router.get("/me/profile", authenticate, requireSelfProfile, profile.getProfile);
router.put("/me/profile", authenticate, requireSelfProfile, profile.updateProfile);
router.get("/me/history/sent", authenticate, history.getSentHistory);
router.get("/me/history/received", authenticate, history.getReceivedHistory);
router.get("/me/history/shipments/:id", authenticate, history.getHistoryShipment);
router.get("/me/history/shipments/:id/document", authenticate, history.getHistoryDocument);
router.get("/me/history/attachments/:id", authenticate, history.getHistoryAttachment);

// ---- users & roles ------------------------------------------------------------
// Users & roles menu: view to read, edit to change.
router.get("/users", authenticate, requirePermission("users", "view"), users.getUsers);
router.post("/users", authenticate, requirePermission("users", "edit"), users.createUserAccount);
router.get("/users/:id", authenticate, requirePermission("users", "view"), users.getUser);
router.put("/users/:id", authenticate, requirePermission("users", "edit"), users.updateUserInfo);
router.put("/users/:id/permissions", authenticate, requirePermission("users", "edit"), users.updateUserPermissions);
router.post("/users/:id/reset-password", authenticate, requirePermission("users", "edit"), users.resetUserPassword);

router.get("/roles", authenticate, requirePermission("users", "view"), roles.getRoles);
router.post("/roles", authenticate, requirePermission("users", "edit"), roles.createRole);
router.get("/roles/:code", authenticate, requirePermission("users", "view"), roles.getRole);
router.put("/roles/:code", authenticate, requirePermission("users", "edit"), roles.updateRole);
router.delete("/roles/:code", authenticate, requirePermission("users", "edit"), roles.deleteRole);

// ---- configuration --------------------------------------------------------------
// Configuration tables (Settings menu): view to read, edit to change. The
// lists are also readable with users.view, because the user screens pick
// desks and departments from them. One control per table; an unknown
// resource answers 404 after the same permission checks.
const masterRead = requireAnyPermission([["settings", "view"], ["users", "view"]]);
const settingsEdit = requirePermission("settings", "edit");
router.get("/master/properties", authenticate, masterRead, property.getProperties);
router.post("/master/properties", authenticate, settingsEdit, property.createProperty);
router.put("/master/properties/:id", authenticate, settingsEdit, property.updateProperty);
router.delete("/master/properties/:id", authenticate, settingsEdit, property.deleteProperty);
router.get("/master/departments", authenticate, masterRead, department.getDepartments);
router.post("/master/departments", authenticate, settingsEdit, department.createDepartment);
router.put("/master/departments/:id", authenticate, settingsEdit, department.updateDepartment);
router.delete("/master/departments/:id", authenticate, settingsEdit, department.deleteDepartment);
router.get("/master/units", authenticate, masterRead, unit.getUnits);
router.post("/master/units", authenticate, settingsEdit, unit.createUnit);
router.put("/master/units/:id", authenticate, settingsEdit, unit.updateUnit);
router.delete("/master/units/:id", authenticate, settingsEdit, unit.deleteUnit);
router.get("/master/return-reasons", authenticate, masterRead, returnReason.getReturnReasons);
router.post("/master/return-reasons", authenticate, settingsEdit, returnReason.createReturnReason);
router.put("/master/return-reasons/:id", authenticate, settingsEdit, returnReason.updateReturnReason);
router.delete("/master/return-reasons/:id", authenticate, settingsEdit, returnReason.deleteReturnReason);
router.get("/master/:resource", authenticate, masterRead, configResource.unknownResource);
router.post("/master/:resource", authenticate, settingsEdit, configResource.unknownResource);
router.put("/master/:resource/:id", authenticate, settingsEdit, configResource.unknownResource);
router.delete("/master/:resource/:id", authenticate, settingsEdit, configResource.unknownResource);

// ---- home ---------------------------------------------------------------------
router.get("/dashboard/summary", authenticate, requirePermission("dashboard", "view"), dashboard.getDashboardSummary);

// ---- shipments ------------------------------------------------------------------
// Reading a shipment needs any shipment menu; the list checks the menu of its
// direction (inbound / outbound / all = track). Each action checks its menu
// here, then the controller locks the row and applies scope (404 outside it,
// 403 wrong side) and status (409) rules. Create, edit, receive and return
// take their photos in the same request (actionForm: JSON, or multipart with
// the JSON in `payload`); there is no separate upload.
const shipmentRead = requireAnyPermission(SHIPMENT_READ);
router.get("/lookups", authenticate, requireAnyPermission([["dashboard", "view"], ["create", "edit"], ["inbound", "view"], ["outbound", "view"], ["track", "view"]]), lookups.getLookups);
router.get("/shipments", authenticate, shipments.getShipments);
router.post("/shipments", authenticate, requirePermission("create", "edit"), actionForm, shipments.createShipment);
// Excel of the tracking search results (same filters and permission as the list).
router.get("/shipments/export", authenticate, shipments.exportShipments);
router.get("/shipments/by-tracking/:trackingNo", authenticate, shipmentRead, shipments.getShipmentByTracking);
// The form's email recipients: the permission of saving a shipment.
const shipmentForm = requireAnyPermission([["create", "edit"], ["outbound", "edit"]]);
router.get("/shipments/email-recipients/defaults", authenticate, shipmentForm, recipients.getDefaultRecipients);
router.get("/shipments/email-recipients/users", authenticate, shipmentForm, recipients.getRecipientUsers);
// "ใบสำคัญส่งของและเอกสาร": read-only prefill of one or more shipments (the
// app edits and prints it in the browser; nothing is saved).
router.post("/shipments/dispatch", authenticate, requireAnyPermission([["outbound", "edit"], ["track", "edit"]]), shipmentActions.bulkDispatch);
router.post("/shipments/print", authenticate, shipmentRead, documents.getPrintDocuments);
router.get("/shipments/:id", authenticate, shipmentRead, shipments.getShipment);
router.put("/shipments/:id", authenticate, requireAnyPermission([["create", "edit"], ["outbound", "edit"]]), actionForm, shipments.updateShipment);
// The shipment's PDF (one at most): same permission and desk rule as editing; read like the shipment.
router.post("/shipments/:id/document", authenticate, requireAnyPermission([["create", "edit"], ["outbound", "edit"]]), documentForm, pdfs.putDocument);
router.delete("/shipments/:id/document", authenticate, requireAnyPermission([["create", "edit"], ["outbound", "edit"]]), pdfs.deleteDocument);
router.get("/shipments/:id/document", authenticate, shipmentRead, pdfs.getDocument);
router.post("/shipments/:id/split", authenticate, requireAnyPermission([["create", "edit"], ["outbound", "edit"]]), shipments.splitShipment);
router.post("/shipments/:id/notify-update", authenticate, requireAnyPermission([["create", "edit"], ["outbound", "edit"]]), shipments.notifyShipmentUpdate);
router.post("/shipments/:id/ship", authenticate, requirePermission("outbound", "edit"), shipmentActions.shipShipment);
router.post("/shipments/:id/cancel", authenticate, requireAnyPermission([["outbound", "edit"], ["outbound", "cancel"]]), shipmentActions.cancelShipment);
router.post("/shipments/:id/confirm-return", authenticate, requirePermission("outbound", "edit"), shipmentActions.confirmReturn);
router.post("/shipments/:id/receive", authenticate, requirePermission("inbound", "edit"), actionForm, shipmentActions.receiveShipment);
router.post("/shipments/:id/return", authenticate, requirePermission("inbound", "edit"), actionForm, shipmentActions.returnShipment);
router.post("/shipments/:id/dispatch", authenticate, requireAnyPermission([["outbound", "edit"], ["track", "edit"]]), shipmentActions.dispatchShipment);
router.post("/shipments/:id/checkpoint", authenticate, requirePermission("track", "edit"), shipmentActions.checkpointShipment);
router.post("/checkpoints", authenticate, requirePermission("track", "edit"), shipmentActions.bulkCheckpoint);
router.get("/attachments/:id", authenticate, shipmentRead, attachments.downloadAttachment);

// ---- settings: archive and scheduled jobs ------------------------------------------
// Archive (settings menu): read-only search with settings.view; the run
// time with settings.edit ("run now" is POST /jobs/archive/run).
router.get("/archive/summary", authenticate, requirePermission("settings", "view"), archive.getArchiveSummary);
router.get("/archive/runs", authenticate, requirePermission("settings", "view"), archive.getArchiveRuns);
router.put("/archive/settings", authenticate, requirePermission("settings", "edit"), archive.updateArchiveSettings);
router.get("/archive/shipments", authenticate, requirePermission("settings", "view"), archive.searchArchivedShipments);
router.get("/archive/shipments/:id", authenticate, requirePermission("settings", "view"), archive.getArchivedShipment);
router.get("/archive/attachments/:id", authenticate, requirePermission("settings", "view"), archive.getArchivedAttachment);
// Scheduled jobs (settings screen).
router.get("/jobs", authenticate, requirePermission("settings", "view"), jobs.getJobs);
router.get("/jobs/runs", authenticate, requirePermission("settings", "view"), jobs.getJobRuns);
router.post("/jobs/:job/run", authenticate, requirePermission("settings", "edit"), jobs.runJobNow);
// Shipment email outbox (settings screen).
router.get("/emails", authenticate, requirePermission("settings", "view"), emails.getEmails);
router.post("/emails/:id/resend", authenticate, requirePermission("settings", "edit"), emails.resendEmail);
router.post("/settings/email/test", authenticate, requirePermission("settings", "edit"), emails.sendTestEmail);

// ---- admin ------------------------------------------------------------------------
// ผู้ดูแลระบบ: role_code = 'ADMIN' only, no menu permission.
const admin = [authenticate, requireAdmin];
router.get("/admin/announcements/recipients", ...admin, announcements.getRecipients);
router.get("/admin/announcements", ...admin, announcements.getAnnouncements);
router.post("/admin/announcements", ...admin, announcements.createAnnouncement);
router.get("/admin/announcements/:id", ...admin, announcements.getAnnouncement);
router.get("/admin/maintenance", ...admin, maintenance.getMaintenance);
router.post("/admin/maintenance/start", ...admin, maintenance.startMaintenance);
router.post("/admin/maintenance/cancel", ...admin, maintenance.cancelMaintenance);
router.post("/admin/maintenance/reopen", ...admin, maintenance.reopenMaintenance);

// ---- report -----------------------------------------------------------------------
// Reports (view only) and their Excel export.
router.get("/reports", authenticate, requirePermission("reports", "view"), reports.getReports);
router.get("/reports/export", authenticate, requirePermission("reports", "view"), reports.exportReport);

// ---- notifications ----------------------------------------------------------------
// Notifications: every signed-in user has a bell for their own rows.
router.get("/notifications", authenticate, notifications.getNotifications);
router.post("/notifications/read-all", authenticate, notifications.markAllNotificationsRead);
router.post("/notifications/:id/read", authenticate, notifications.markNotificationRead);

module.exports = router;
