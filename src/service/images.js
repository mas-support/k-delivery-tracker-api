// User-attached photos (item, receive, return) are re-encoded here before
// anything is stored: JPEG, PNG or HEIC / HEIF only, recognised by their
// first bytes (Windows often sends HEIC with an empty type). HEIC is decoded
// to JPEG first (service/heic.js, a worker thread; the decoder applies the
// file's rotation). Then: rotated by EXIF (JPEG / PNG only — never twice),
// scaled to at most 1280 px on the long side (JPEG quality 75), metadata stripped, saved as
// JPEG. Signatures stay PNG (same clean-up, no resize). The server is
// authoritative: the app also scales JPEG / PNG down, but nothing it sends is
// stored as is.
const sharp = require("sharp");
const { AppError } = require("./appErrors");
const { heicToJpeg } = require("./heic");
const { checkPdf } = require("./pdfFiles");

const MAX_SIDE = 1280;
const JPEG_QUALITY = 75;
// HEIF brands of HEIC files (major or compatible brand in the ftyp box).
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];
const UNSUPPORTED_PHOTO = "รองรับเฉพาะไฟล์ JPG, PNG และ HEIC";
// Converted photos of one request (one action) together.
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_PHOTOS = 3;
// A decoded image larger than this (in pixels) is refused before decoding.
const MAX_INPUT_PIXELS = 50 * 1000 * 1000;

const unsupported = (message = UNSUPPORTED_PHOTO) => new AppError(415, "UNSUPPORTED_FILE_TYPE", message);

// "jpeg" | "png" | "heic" from the first bytes, else null (GIF, WebP, AVIF,
// SVG, anything else).
function detectPhotoType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.toString("latin1", 4, 8) === "ftyp") {
    const boxSize = Math.min(buf.readUInt32BE(0), buf.length, 256);
    const brands = [buf.toString("latin1", 8, 12)];
    for (let i = 16; i + 4 <= boxSize; i += 4) brands.push(buf.toString("latin1", i, i + 4));
    if (brands.some((b) => b === "avif" || b === "avis")) return null;
    if (brands.some((b) => HEIC_BRANDS.includes(b)) || (brands[0] === "mif1" && brands.includes("heic"))) return "heic";
  }
  return null;
}

async function formatOf(buffer) {
  try {
    return (await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()).format;
  } catch {
    return null;
  }
}

async function toJpeg(buffer) {
  const type = detectPhotoType(buffer);
  if (!type) throw unsupported();
  // A HEIC comes out of the decoder upright and without EXIF: no second rotation.
  const source = type === "heic" ? await heicToJpeg(buffer) : buffer;
  try {
    const img = sharp(source, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
    return await (type === "heic" ? img : img.rotate())
      .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
  } catch {
    throw unsupported("อ่านไฟล์รูปไม่ได้ " + UNSUPPORTED_PHOTO);
  }
}

async function toPng(buffer) {
  if ((await formatOf(buffer)) !== "png") throw unsupported("A signature must be a PNG image");
  try {
    return await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).png({ compressionLevel: 9 }).toBuffer();
  } catch {
    throw unsupported("The image could not be read");
  }
}

// files: multer files (buffer, originalname). Returns [{ buffer, mime, ext,
// name }] ready to store, or throws 415 / 413.
async function convertUploads(files, { signature = false } = {}) {
  const out = [];
  for (const f of files) {
    const buffer = signature ? await toPng(f.buffer) : await toJpeg(f.buffer);
    out.push({ buffer, mime: signature ? "image/png" : "image/jpeg", ext: signature ? "png" : "jpg", name: f.originalname });
  }
  const total = out.reduce((n, x) => n + x.buffer.length, 0);
  if (total > MAX_TOTAL_BYTES) {
    throw new AppError(413, "PHOTOS_TOO_LARGE", "The photos are larger than 2 MB together after conversion", { totalBytes: total, maxBytes: MAX_TOTAL_BYTES });
  }
  return out;
}

// The files of one action (uploadMiddleware: req.photos, req.signature,
// req.document), all converted / checked before the action writes anything:
// { photos, signature, document }. A signature or a PDF where the action
// takes none is refused (400).
async function convertActionFiles(req, { signature = false, document = false } = {}) {
  if (req.signature && !signature) throw new AppError(400, "UPLOAD_INVALID", "This action takes no signature");
  if (req.document && !document) throw new AppError(400, "UPLOAD_INVALID", "This action takes no PDF document");
  const photos = req.photos && req.photos.length ? await convertUploads(req.photos) : [];
  const sig = req.signature ? (await convertUploads([req.signature], { signature: true }))[0] : null;
  const doc = req.document ? await checkPdf(req.document) : null;
  return { photos, signature: sig, document: doc };
}

module.exports = { detectPhotoType, MAX_PHOTOS, convertActionFiles };
