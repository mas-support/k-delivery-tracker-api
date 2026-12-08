// HEIC / HEIF -> JPEG in a worker thread (service/heicWorker.js), one file at
// a time (concurrency 1: decoding a 12 MP photo takes about a second and a
// few hundred MB of memory), 30 s per file. A worker that times out is
// terminated and a fresh one starts with the next file. The worker is
// unref'd, so it never keeps the process alive; closeHeicWorker() ends it.
const path = require("path");
const { Worker } = require("worker_threads");
const { AppError } = require("./appErrors");

const TIMEOUT_MS = 30000;
const FAILED = "แปลงไฟล์ HEIC ไม่สำเร็จ กรุณาลองไฟล์อื่น หรือแปลงเป็น JPG ก่อนแนบ";
const TIMED_OUT = "แปลงไฟล์ HEIC ไม่สำเร็จ (ใช้เวลานานเกินไป) กรุณาลองใหม่ หรือแปลงเป็น JPG ก่อนแนบ";

let worker = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject }
let queue = Promise.resolve(); // concurrency 1

function startWorker() {
  worker = new Worker(path.join(__dirname, "heicWorker.js"));
  worker.unref();
  worker.on("message", ({ id, ok, jpeg, error }) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (ok) p.resolve(Buffer.from(jpeg));
    else p.reject(new AppError(422, "HEIC_CONVERT_FAILED", FAILED, { reason: error }));
  });
  worker.on("error", (err) => failAll(err));
  worker.on("exit", () => {
    worker = null;
    failAll(new Error("HEIC worker stopped"));
  });
  return worker;
}

function failAll(err) {
  for (const [id, p] of pending) {
    pending.delete(id);
    p.reject(new AppError(422, "HEIC_CONVERT_FAILED", FAILED, { reason: String(err.message || err) }));
  }
}

function convertOne(buffer) {
  return new Promise((resolve, reject) => {
    const w = worker || startWorker();
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      w.terminate().catch(() => {});
      worker = null;
      reject(new AppError(422, "HEIC_CONVERT_FAILED", TIMED_OUT, { reason: "timeout" }));
    }, TIMEOUT_MS);
    timer.unref();
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    w.postMessage({ id, buffer });
  });
}

// JPEG (Buffer) of a HEIC / HEIF file's primary image, correctly oriented.
function heicToJpeg(buffer) {
  const run = queue.then(() => convertOne(buffer));
  queue = run.catch(() => {});
  return run;
}

async function closeHeicWorker() {
  if (worker) await worker.terminate().catch(() => {});
  worker = null;
}

module.exports = { heicToJpeg, closeHeicWorker };
