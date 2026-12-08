// worker_threads worker (service/heic.js): decodes the primary image of a
// HEIC / HEIF file to JPEG with heic-convert (libheif compiled to WASM, no
// native code). The decoder applies the file's own rotation / mirroring, so
// the JPEG comes out the right way up and without EXIF.
const { parentPort } = require("worker_threads");
const convert = require("heic-convert");

parentPort.on("message", async ({ id, buffer }) => {
  try {
    const out = await convert({ buffer: Buffer.from(buffer), format: "JPEG", quality: 0.92 });
    const jpeg = Buffer.from(out);
    parentPort.postMessage({ id, ok: true, jpeg });
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
});
