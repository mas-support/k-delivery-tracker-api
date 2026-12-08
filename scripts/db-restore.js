// Restores a backup folder into the TEST databases (and the test storage
// folders), then checks the row counts against the backup's manifest.
//   npm run db:restore -- <backup folder or its name in the backups folder>
// It never touches dev or production: the npm script runs it with
// NODE_ENV=test, and the targets must be _test names. The dumps name the
// source databases inside routines and views (the archive procedure writes
// to the archive database by name), so those names are rewritten to the
// test names on the way in. Everything runs through the API's mysql2 pool.
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const yauzl = require("yauzl");
const mysql = require("mysql2/promise");
const config = require("../src/config/env");
const pool = require("../src/config/database");
const { getConnection } = require("../src/models/query");
const { loadSqlFile } = require("../src/service/backup");

function resolveFolder(arg) {
  if (!arg) throw new Error("Usage: npm run db:restore -- <backup folder>");
  // A bare folder name is looked up where the API makes its backups.
  const candidates = [path.resolve(arg), path.join(config.backup.sourceDir, arg)];
  const folder = candidates.find((p) => fs.existsSync(path.join(p, "manifest.json")));
  if (!folder) throw new Error(`No backup (manifest.json) at ${candidates.join(" or ")}`);
  return folder;
}

async function ensureDatabase(name) {
  const server = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password, charset: "utf8mb4" });
  try {
    await server.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await server.end();
  }
}

// files.zip: storage/... -> storageDir, archive-storage/... -> archiveStorageDir.
function extract(zipFile, targets) {
  return new Promise((resolve, reject) => {
    let count = 0;
    yauzl.open(zipFile, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      zip.on("error", reject);
      zip.on("end", () => resolve(count));
      zip.on("entry", (entry) => {
        const [prefix, ...rest] = entry.fileName.split("/");
        const root = targets[prefix];
        if (!root || /\/$/.test(entry.fileName) || !rest.length) return zip.readEntry();
        const dest = path.resolve(root, ...rest);
        if (!dest.startsWith(path.resolve(root) + path.sep)) return reject(new Error(`Unsafe path in zip: ${entry.fileName}`));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        zip.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          stream.pipe(fs.createWriteStream(dest)).on("close", () => {
            count += 1;
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

async function restore(folderArg, { mainName = config.db.name, archiveName = config.db.archiveName, storageDir = config.storageDir, archiveStorageDir = config.archiveStorageDir, log = console.log } = {}) {
  for (const n of [mainName, archiveName]) {
    if (!/^[A-Za-z0-9_]+_test$/.test(n)) throw new Error(`Restore targets must be _test databases (got ${n})`);
  }
  const folder = resolveFolder(folderArg);
  const manifest = JSON.parse(await fsp.readFile(path.join(folder, "manifest.json"), "utf8"));
  const renames = [
    [manifest.databases.archive, archiveName],
    [manifest.databases.main, mainName],
  ];
  log(`Restoring ${path.basename(folder)} (${manifest.databases.main} + ${manifest.databases.archive}) into ${mainName} + ${archiveName}`);

  // The pool's default database (a test database) may be missing after an
  // interrupted restore; pooled connections cannot open until it exists.
  await ensureDatabase(config.db.name);
  // One connection of its own: USE changes its default database, so it is
  // destroyed afterwards instead of going back to the pool.
  const conn = await getConnection();
  let got;
  let procBody;
  try {
    for (const n of [mainName, archiveName]) {
      await conn.query(`DROP DATABASE IF EXISTS \`${n}\``);
      await conn.query(`CREATE DATABASE \`${n}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    }
    // Archive first: the main database's procedure refers to it.
    await conn.query(`USE \`${archiveName}\``);
    await loadSqlFile(conn, path.join(folder, "archive.sql"), renames);
    await conn.query(`USE \`${mainName}\``);
    await loadSqlFile(conn, path.join(folder, "main.sql"), renames);

    const one = async (sql) => Number((await conn.query(sql))[0][0].n);
    got = {
      main: {
        shipments: await one("SELECT COUNT(*) AS n FROM shipments"),
        shipment_attachments: await one("SELECT COUNT(*) AS n FROM shipment_attachments"),
        users: await one("SELECT COUNT(*) AS n FROM users"),
      },
      archive: { shipments: await one(`SELECT COUNT(*) AS n FROM \`${archiveName}\`.shipments`) },
    };
    const [[proc]] = await conn.query("SHOW CREATE PROCEDURE sp_archive_completed_shipments");
    procBody = proc["Create Procedure"] || "";
  } finally {
    conn.destroy();
  }

  for (const dir of [storageDir, archiveStorageDir]) await fsp.rm(dir, { recursive: true, force: true });
  const files = await extract(path.join(folder, "files.zip"), { storage: storageDir, "archive-storage": archiveStorageDir });

  const ok = JSON.stringify(got) === JSON.stringify(manifest.counts) && procBody.includes(`\`${archiveName}\``) && !procBody.includes(`\`${manifest.databases.archive}\``);
  log(`Rows: ${JSON.stringify(got)}; files: ${files}`);
  log(ok ? "Restore verified: row counts match the backup manifest." : `Restore MISMATCH: expected ${JSON.stringify(manifest.counts)}`);
  if (!ok) throw new Error("Restore verification failed");
  return { folder: path.basename(folder), counts: got, files };
}

module.exports = { restore };

if (require.main === module) {
  if (!config.isTest) {
    console.error("db:restore restores into the test databases only: run it as npm run db:restore -- <folder>");
    process.exit(1);
  }
  // Under NODE_ENV=test the pool's sockets do not keep Node alive
  // (src/config/database.js): this timer does, until the restore is done.
  const keepAlive = setInterval(() => {}, 60000);
  restore(process.argv[2])
    .then(() => pool.promise().end())
    .catch(async (err) => {
      console.error(err.message);
      await pool.promise().end();
      process.exitCode = 1;
    })
    .finally(() => clearInterval(keepAlive));
}
