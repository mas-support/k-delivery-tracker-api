// Nightly backup (01:00, or "run now"): one folder per run in the backups
// folder (beside STORAGE_DIR),
//   kx-backup-YYYYMMDD-HHmmss/
//     main.sql       the main database (tables, rows, views, routines, triggers)
//     archive.sql    the archive database
//     files.zip      storage/ and archive-storage/
//     manifest.json  when, database names, row counts, file counts (restore checks them)
// The dumps are written by the API itself through the mysql2 pool (no
// MariaDB command-line tools): SHOW CREATE for every object, rows read in
// chunks and written as batched INSERTs. Both databases are read on one
// connection inside one consistent snapshot (REPEATABLE READ), so the dumps
// and the manifest counts agree without locking the API. The files load
// with loadSqlFile() (db:restore) or with the mariadb client.
// Folders older than 14 days are deleted; nothing else in the folder is touched.
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const readline = require("readline");
const archiver = require("archiver");
const mysql = require("mysql2");
const config = require("../config/env");
const { getConnection } = require("../models/query");

const FOLDER = /^kx-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/;
const CHUNK_ROWS = 1000; // rows per SELECT
const INSERT_ROWS = 200; // rows per INSERT statement
const INSERT_BYTES = 1024 * 1024; // and at most ~1 MB of SQL per INSERT

const id = (name) => "`" + String(name).replace(/`/g, "``") + "`";

function stamp(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600 * 1000).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

// Written to a file with back-pressure; end() resolves once it is flushed.
function sqlWriter(file) {
  const out = fs.createWriteStream(file, "utf8");
  let failed = null;
  out.on("error", (e) => (failed = e));
  return {
    async write(text) {
      if (failed) throw failed;
      if (!out.write(text)) await new Promise((resolve) => out.once("drain", resolve));
      if (failed) throw failed;
    },
    end: () => new Promise((resolve, reject) => (failed ? reject(failed) : out.end(resolve))),
  };
}

// DEFINER=`user`@`host` is dropped so the objects load under any account.
const noDefiner = (sql) => sql.replace(/\s+DEFINER=`(?:[^`]|``)*`@`(?:[^`]|``)*`/, "");

// Views in an order where each comes after the views it reads.
function orderViews(views) {
  const left = new Map(views.map((v) => [v.name, v]));
  const ordered = [];
  while (left.size) {
    const ready = [...left.values()].find((v) => ![...left.keys()].some((other) => other !== v.name && v.sql.includes(id(other))));
    const next = ready || left.values().next().value;
    ordered.push(next);
    left.delete(next.name);
  }
  return ordered;
}

async function dumpTableRows(conn, database, table, w) {
  const columns = await conn.query(
    `SELECT COLUMN_NAME AS name, COLUMN_KEY AS ckey, EXTRA AS extra
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
    [database, table]
  ).then(([rows]) => rows);
  // Generated columns are computed again on load; they cannot be inserted.
  // EXTRA marks them on every server (IS_GENERATED is missing on MySQL 5.6):
  // "VIRTUAL GENERATED" / "STORED GENERATED", or MariaDB's "VIRTUAL" / "PERSISTENT".
  const cols = columns.filter((c) => !/GENERATED|^VIRTUAL$|^PERSISTENT$/i.test(String(c.extra || "").trim())).map((c) => c.name);
  const keys = await conn.query(`SHOW KEYS FROM ${id(database)}.${id(table)} WHERE Key_name = 'PRIMARY'`).then(([rows]) => rows.sort((a, b) => a.Seq_in_index - b.Seq_in_index).map((r) => r.Column_name));
  const from = `SELECT ${cols.map(id).join(", ")} FROM ${id(database)}.${id(table)}`;
  const head = `INSERT INTO ${id(table)} (${cols.map(id).join(", ")}) VALUES\n`;

  let rows = 0;
  let batch = [];
  let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    await w.write(head + batch.join(",\n") + ";\n");
    batch = [];
    bytes = 0;
  };
  // Keyset paging on a one-column primary key; otherwise ordered pages.
  const single = keys.length === 1 && cols.includes(keys[0]) ? keys[0] : null;
  const order = (keys.length ? keys : cols).map(id).join(", ");
  let last;
  for (let offset = 0; ; offset += CHUNK_ROWS) {
    const [chunk] = single
      ? await conn.query(`${from}${last === undefined ? "" : ` WHERE ${id(single)} > ?`} ORDER BY ${id(single)} LIMIT ${CHUNK_ROWS}`, last === undefined ? [] : [last])
      : await conn.query(`${from} ORDER BY ${order} LIMIT ${CHUNK_ROWS} OFFSET ${offset}`);
    for (const row of chunk) {
      const values = "(" + cols.map((c) => mysql.escape(row[c])).join(",") + ")";
      batch.push(values);
      bytes += values.length;
      if (batch.length >= INSERT_ROWS || bytes >= INSERT_BYTES) await flush();
    }
    rows += chunk.length;
    if (chunk.length < CHUNK_ROWS) break;
    if (single) last = chunk[chunk.length - 1][single];
  }
  await flush();
  return rows;
}

// One database to one .sql file, on `conn` (inside the caller's snapshot).
// Returns { table: rowCount }.
async function dumpDatabase(conn, database, file) {
  const w = sqlWriter(file);
  const counts = {};
  try {
    await w.write(
      `-- K Delivery Tracker backup of ${id(database)}, ${new Date().toISOString()}\n` +
        "SET NAMES utf8mb4;\nSET time_zone = '+07:00';\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\nSET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n"
    );
    const [objects] = await conn.query(`SHOW FULL TABLES FROM ${id(database)}`);
    const nameKey = `Tables_in_${database}`;
    const tables = objects.filter((o) => o.Table_type === "BASE TABLE").map((o) => o[nameKey]).sort();
    const viewNames = objects.filter((o) => o.Table_type === "VIEW").map((o) => o[nameKey]).sort();

    for (const t of tables) {
      const [[created]] = await conn.query(`SHOW CREATE TABLE ${id(database)}.${id(t)}`);
      await w.write(`DROP TABLE IF EXISTS ${id(t)};\n${created["Create Table"]};\n`);
      counts[t] = await dumpTableRows(conn, database, t, w);
      await w.write("\n");
    }

    const views = [];
    for (const v of viewNames) {
      const [[created]] = await conn.query(`SHOW CREATE VIEW ${id(database)}.${id(v)}`);
      views.push({ name: v, sql: noDefiner(created["Create View"]) });
    }
    for (const v of orderViews(views)) await w.write(`DROP VIEW IF EXISTS ${id(v.name)};\n${v.sql};\n\n`);

    // Routines and triggers contain ";" in their bodies: DELIMITER ;; around
    // them, as the mariadb client expects (loadSqlFile() reads it too).
    const routines = [];
    for (const kind of ["PROCEDURE", "FUNCTION"]) {
      const [list] = await conn.query(`SHOW ${kind} STATUS WHERE Db = ?`, [database]);
      for (const r of list.sort((a, b) => a.Name.localeCompare(b.Name))) {
        const [[created]] = await conn.query(`SHOW CREATE ${kind} ${id(database)}.${id(r.Name)}`);
        routines.push(`DROP ${kind} IF EXISTS ${id(r.Name)};;\n${noDefiner(created[kind === "PROCEDURE" ? "Create Procedure" : "Create Function"])};;\n`);
      }
    }
    const [triggers] = await conn.query(`SHOW TRIGGERS FROM ${id(database)}`);
    for (const t of triggers) {
      const [[created]] = await conn.query(`SHOW CREATE TRIGGER ${id(database)}.${id(t.Trigger)}`);
      routines.push(`DROP TRIGGER IF EXISTS ${id(t.Trigger)};;\n${noDefiner(created["SQL Original Statement"])};;\n`);
    }
    if (routines.length) await w.write(`DELIMITER ;;\n${routines.join("\n")}DELIMITER ;\n\n`);

    await w.write("SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n");
  } finally {
    await w.end();
  }
  return counts;
}

// Reads `file` statement by statement (DELIMITER lines honoured) and runs
// each on `conn`, whose default database is the target. `renames` maps
// source database names to target names (backtick-quoted occurrences).
// Returns the number of statements run.
async function loadSqlFile(conn, file, renames = []) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, "utf8"), crlfDelay: Infinity });
  let delimiter = ";";
  let buf = [];
  let statements = 0;
  for await (const line of rl) {
    if (!buf.length && (line === "" || line.startsWith("-- "))) continue;
    const d = !buf.length && line.match(/^DELIMITER\s+(\S+)\s*$/);
    if (d) {
      delimiter = d[1];
      continue;
    }
    buf.push(line);
    if (!line.endsWith(delimiter)) continue;
    let sql = buf.join("\n").slice(0, -delimiter.length);
    buf = [];
    for (const [from, to] of renames) sql = sql.split(id(from)).join(id(to));
    if (sql.trim()) {
      await conn.query(sql);
      statements += 1;
    }
  }
  if (buf.join("").trim()) throw new Error(`${path.basename(file)}: unterminated statement at the end of the file`);
  return statements;
}

// Zips each existing folder under its own prefix.
function zipFolders(file, folders) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    const zip = archiver("zip", { zlib: { level: 6 } });
    let count = 0;
    zip.on("entry", () => (count += 1));
    zip.on("warning", (e) => (e.code === "ENOENT" ? null : reject(e)));
    zip.on("error", reject);
    out.on("close", () => resolve(count));
    zip.pipe(out);
    for (const [dir, prefix] of folders) if (fs.existsSync(dir)) zip.directory(dir, prefix);
    zip.finalize();
  });
}

// The rows the manifest records (and db:restore checks), from the dumps.
function manifestCounts(main, archive) {
  return {
    main: { shipments: main.shipments, shipment_attachments: main.shipment_attachments, users: main.users },
    archive: { shipments: archive.shipments },
  };
}

async function folderSize(dir) {
  let total = 0;
  for (const name of await fsp.readdir(dir)) total += (await fsp.stat(path.join(dir, name))).size;
  return total;
}

// Deletes backup folders older than the retention; returns their names.
async function prune(now = new Date()) {
  if (!fs.existsSync(config.backup.dir)) return [];
  const limit = now.getTime() - config.backup.retentionDays * 86400000;
  const deleted = [];
  for (const name of await fsp.readdir(config.backup.dir)) {
    const m = name.match(FOLDER);
    if (!m) continue;
    const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 7 * 3600 * 1000;
    if (at < limit) {
      await fsp.rm(path.join(config.backup.dir, name), { recursive: true, force: true });
      deleted.push(name);
    }
  }
  return deleted;
}

async function runBackup({ now = new Date() } = {}) {
  const name = `kx-backup-${stamp(now)}`;
  const folder = path.join(config.backup.dir, name);
  await fsp.mkdir(folder, { recursive: true });
  try {
    let tables;
    const conn = await getConnection();
    try {
      await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
      const main = await dumpDatabase(conn, config.db.name, path.join(folder, "main.sql"));
      const archive = await dumpDatabase(conn, config.db.archiveName, path.join(folder, "archive.sql"));
      await conn.commit();
      tables = { main, archive };
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
    const counts = manifestCounts(tables.main, tables.archive);
    const fileCount = await zipFolders(path.join(folder, "files.zip"), [
      [config.storageDir, "storage"],
      [config.archiveStorageDir, "archive-storage"],
    ]);
    const manifest = {
      createdAt: new Date().toISOString(),
      databases: { main: config.db.name, archive: config.db.archiveName },
      counts,
      tables,
      zipEntries: fileCount,
      retentionDays: config.backup.retentionDays,
    };
    await fsp.writeFile(path.join(folder, "manifest.json"), JSON.stringify(manifest, null, 2));
    const deleted = await prune(now);
    return { folder: name, path: folder, sizeMb: Math.round((await folderSize(folder)) / 10485.76) / 100, counts, zipEntries: fileCount, deleted };
  } catch (err) {
    // A half-written backup is worse than none: remove it.
    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

module.exports = { runBackup, prune, loadSqlFile, FOLDER };
