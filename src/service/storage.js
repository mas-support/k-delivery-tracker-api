// Attachment files under config.storageDir (outside both projects). Names are
// random; shipment_attachments.file_path keeps the path relative to the
// storage root ("shipments/2026/10/<32 hex>.jpg"), so the root can move.
const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const config = require("../config/env");

function absolutePath(relative, rootDir = config.storageDir) {
  const root = path.resolve(rootDir);
  const abs = path.resolve(root, relative);
  // file_path comes from our own rows, but never serve outside the root.
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error(`Attachment path escapes the storage root: ${relative}`);
  return abs;
}

// Where a stored file is now: STORAGE_DIR, or ARCHIVE_STORAGE_DIR once its
// shipment has been archived. null when neither has it.
async function findFile(relative) {
  for (const root of [config.storageDir, config.archiveStorageDir]) {
    const abs = absolutePath(relative, root);
    try {
      if ((await fs.stat(abs)).isFile()) return abs;
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
  return null;
}

async function saveFile(buffer, ext) {
  const now = new Date(Date.now() + 7 * 3600 * 1000).toISOString();
  const relative = ["shipments", now.slice(0, 4), now.slice(5, 7), `${crypto.randomBytes(16).toString("hex")}.${ext}`].join("/");
  const abs = absolutePath(relative);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buffer, { flag: "wx" });
  return relative;
}

// A copy of a stored file under a new random name (same extension); returns
// the new relative path. The source may already be in the archive folder.
async function copyStoredFile(relative) {
  const src = await findFile(relative);
  if (!src) throw new Error(`Stored file is missing: ${relative}`);
  return saveFile(await fs.readFile(src), path.extname(relative).slice(1) || "bin");
}

// Best effort: a missing file is not an error.
async function removeStoredFiles(relatives) {
  for (const rel of relatives || []) {
    try {
      await fs.unlink(absolutePath(rel));
    } catch (err) {
      if (err.code !== "ENOENT") console.error("Could not remove attachment file", rel, err.message);
    }
  }
}

// Streams a stored attachment row (file_path, mime_type, attachment_id,
// file_name) from
// STORAGE_DIR or ARCHIVE_STORAGE_DIR; `missing()` builds the 404 error.
async function sendStoredFile(res, a, missing) {
  const file = await findFile(a.file_path);
  if (!file) throw missing();
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }[a.mime_type] || "bin";
  // The stored name (Thai allowed) as filename*, for "save as" of a PDF.
  const named = a.file_name ? `; filename*=UTF-8''${encodeURIComponent(a.file_name)}` : "";
  res.setHeader("Content-Type", a.mime_type);
  res.setHeader("Content-Disposition", `inline; filename="attachment-${a.attachment_id}.${ext}"${named}`);
  res.setHeader("Cache-Control", "private, no-store");
  await new Promise((resolve, reject) => {
    res.sendFile(file, { dotfiles: "deny", headers: {} }, (err) => {
      if (!err) return resolve();
      if (err.code === "ENOENT" && !res.headersSent) return reject(missing());
      return reject(err);
    });
  });
}

module.exports = { absolutePath, saveFile, copyStoredFile, removeStoredFiles, sendStoredFile };
