// The optional PDF of a shipment (shipment_attachments kind DOCUMENT, at most
// one per shipment). The app compresses large PDFs before sending; the
// server only checks: the %PDF- magic bytes, at most 2 MB as sent (the raw
// upload limit is 20 MB, uploadMiddleware), not encrypted, and readable with
// at least one page (pdf-lib). Stored as sent.
const { PDFDocument } = require("pdf-lib");
const { AppError } = require("./appErrors");

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const PDF_MAGIC = Buffer.from("%PDF-", "latin1");

const isPdf = (buf) => !!buf && buf.length >= PDF_MAGIC.length && buf.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);

// file: a multer file (buffer, originalname). Returns { buffer, mime, ext,
// name } ready to store, or throws 415 / 413.
async function checkPdf(file) {
  if (!isPdf(file.buffer)) throw new AppError(415, "UNSUPPORTED_FILE_TYPE", "รองรับเฉพาะไฟล์ PDF");
  if (file.buffer.length > MAX_DOCUMENT_BYTES) {
    throw new AppError(413, "DOCUMENT_TOO_LARGE", "ไฟล์ PDF ใหญ่เกิน 2 MB", { sizeBytes: file.buffer.length, maxBytes: MAX_DOCUMENT_BYTES });
  }
  let encrypted = false;
  let pages = 0;
  try {
    const doc = await PDFDocument.load(file.buffer, { ignoreEncryption: true, updateMetadata: false });
    encrypted = doc.isEncrypted;
    pages = encrypted ? 0 : doc.getPageCount();
  } catch {
    pages = 0;
  }
  if (encrypted) throw new AppError(415, "PDF_ENCRYPTED", "ไฟล์ PDF มีรหัสผ่านหรือถูกเข้ารหัส กรุณาใช้ไฟล์ที่ไม่ล็อก");
  if (!pages) throw new AppError(415, "PDF_UNREADABLE", "อ่านไฟล์ PDF ไม่ได้ ไฟล์อาจเสีย");
  return { buffer: file.buffer, mime: "application/pdf", ext: "pdf", name: file.originalname };
}

module.exports = { checkPdf };
