// The archive job (scheduled at app_settings.archive_run_time, or "run now"):
//  1. CALL sp_archive_completed_shipments(archive_retention_days, user): moves
//     finished shipments completed more than N days ago, with their items,
//     events and attachment rows, to the archive database (one transaction)
//     and records the run in archive_runs.
//  2. Moves those attachment files from STORAGE_DIR to ARCHIVE_STORAGE_DIR at
//     the same relative path: copy, verify the size, then delete the source.
//     File errors do not undo the rows; they are recorded on the run
//     (files_failed, file_errors) and downloads look in both folders.
const fs = require("fs/promises");
const path = require("path");
const config = require("../config/env");
const archiveModels = require("../models/archive/archiveModels");
const appSettingModels = require("../models/config/appSettingModels");
const { absolutePath } = require("./storage");

async function setting(key, fallback) {
  const value = await appSettingModels.getSettingDB(key);
  return value === undefined ? fallback : value;
}

const retentionDays = async () => Number(await setting("archive_retention_days", "90"));
const runTime = async () => setting("archive_run_time", "02:00");

// Same rule as the procedure: finished more than N days ago, and a split
// family (a draft and everything split from it, at any depth) only when
// every member qualifies.
async function eligibleCount(conn = null) {
  const days = await retentionDays();
  const qualifying = await archiveModels.countEligibleDB(days, conn);
  const rows = await archiveModels.getSplitFamilyRowsDB(days, conn);
  const parent = new Map(rows.map((r) => [r.shipment_id, r.split_from_shipment_id]));
  const rootOf = (id) => {
    let cur = id;
    for (let i = 0; i < 1000 && parent.get(cur) != null; i++) cur = parent.get(cur);
    return cur;
  };
  const blocked = new Set(rows.filter((r) => Number(r.qualifies) !== 1).map((r) => rootOf(r.shipment_id)));
  const held = rows.filter((r) => Number(r.qualifies) === 1 && blocked.has(rootOf(r.shipment_id))).length;
  return qualifying - held;
}

// One file: STORAGE_DIR/rel -> ARCHIVE_STORAGE_DIR/rel. Re-running is safe: a
// file already in the archive folder with the right size counts as moved.
async function moveFile(rel, expectedSize) {
  const src = absolutePath(rel, config.storageDir);
  const dst = absolutePath(rel, config.archiveStorageDir);
  const size = async (p) => {
    try {
      return (await fs.stat(p)).size;
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
  };
  const srcSize = await size(src);
  if (srcSize === null) {
    if ((await size(dst)) === expectedSize) return;
    throw new Error("Source file is missing");
  }
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(src, dst);
  const copied = await size(dst);
  if (copied !== srcSize) {
    await fs.unlink(dst).catch(() => {});
    throw new Error(`Size mismatch after copy (${srcSize} -> ${copied})`);
  }
  await fs.unlink(src);
}

// Runs the archive; returns the summary stored in job_runs.detail.
async function runArchive({ triggeredBy = null } = {}) {
  const days = await retentionDays();
  const out = await archiveModels.callArchiveProcedureDB(days, triggeredBy);
  const runId = Number(out.run_id);
  const moved = Number(out.shipments_moved);

  const files = await archiveModels.getRunAttachmentFilesDB(runId);
  const errors = [];
  for (const f of files) {
    try {
      await moveFile(f.file_path, Number(f.size_bytes));
    } catch (err) {
      errors.push({ attachmentId: Number(f.attachment_id), path: f.file_path, error: String(err.message || err).slice(0, 300) });
    }
  }
  await archiveModels.setRunFileResultDB(runId, {
    filesMoved: files.length - errors.length,
    filesFailed: errors.length,
    fileErrors: errors.length ? JSON.stringify(errors).slice(0, 60000) : null,
  });
  return { archiveRunId: runId, retentionDays: days, shipmentsMoved: moved, filesMoved: files.length - errors.length, filesFailed: errors.length };
}

module.exports = { retentionDays, runTime, eligibleCount, runArchive, moveFile };
