const fs = require("fs");
const os = require("os");
const path = require("path");

// The only file that reads the environment (process.env); everything else
// imports this object. Only the variables below are read.
//   Development: k-express-api/.env.
//   Production: pm2 env_production (ecosystem.config.js) sets every variable.
// .env is loaded only when the file exists and never overrides a variable
// already set (even an empty one), so pm2's values always win.
const ENV_FILE = path.join(__dirname, "..", "..", ".env");

// Loads `file` into process.env without overriding; false when it is missing.
function loadDotenv(file) {
  if (!fs.existsSync(file)) return false;
  require("dotenv").config({ path: file, override: false, quiet: true });
  return true;
}
loadDotenv(ENV_FILE);

const raw = (name) => (process.env[name] === undefined ? undefined : String(process.env[name]).trim());
const has = (name) => raw(name) !== undefined && raw(name) !== "";
const str = (name, fallback) => (has(name) ? raw(name) : fallback);
const int = (name, fallback) => (has(name) && Number.isFinite(Number(raw(name))) ? Number(raw(name)) : fallback);
const bool = (name, fallback) => (has(name) ? raw(name) === "true" || raw(name) === "1" : fallback);

// NODE_ENV: development (default), test (npm test) or production.
const env = str("NODE_ENV", "development");
const isTest = env === "test";
const isProduction = env === "production";

// PORT: the HTTP port of the API.
const port = int("PORT", 3000);

// DB_HOST, DB_PORT, DB_USER, DB_PASSWORD: the MariaDB 11.4 server.
const dbHost = str("DB_HOST", "localhost");
const dbPort = int("DB_PORT", 3306);
const dbUser = str("DB_USER", "root");
const dbPassword = raw("DB_PASSWORD") || "";

// DB_NAME, DB_ARCHIVE_NAME: the main and archive databases.
// DB_NAME_TEST, DB_ARCHIVE_NAME_TEST: used instead under NODE_ENV=test; they
// must end in _test so `npm test` can never drop or seed dev or production.
const dbName = isTest ? str("DB_NAME_TEST", "kj_express_test") : str("DB_NAME", "kj_express");
const archiveName = isTest ? str("DB_ARCHIVE_NAME_TEST", "kj_express_archive_test") : str("DB_ARCHIVE_NAME", "kj_express_archive");

// JWT_SECRET: signs access tokens (production: at least 32 characters).
const jwtSecret = str("JWT_SECRET", isTest ? "test-secret" : "");

// ACCESS_TOKEN_TTL: access token lifetime (jsonwebtoken format, e.g. 15m).
const accessTokenTtl = str("ACCESS_TOKEN_TTL", "3h");

// REFRESH_TOKEN_TTL_DAYS: refresh cookie / session lifetime in days.
const refreshTokenTtlDays = int("REFRESH_TOKEN_TTL_DAYS", 7);

// COOKIE_SECURE: the refresh cookie is HTTPS-only (default on in production).
const cookieSecure = bool("COOKIE_SECURE", isProduction);

// BCRYPT_ROUNDS: password hash cost (tests always use 4, for speed).
const bcryptRounds = isTest ? 4 : int("BCRYPT_ROUNDS", 12);

// LOGIN_RATE_LIMIT_WINDOW_MINUTES, LOGIN_RATE_LIMIT_MAX: login attempts per
// client address per window (tests: a high constant so suites never hit it).
const LOGIN_RATE_LIMIT_MAX_TEST = 1000;
const loginRateLimitWindowMs = int("LOGIN_RATE_LIMIT_WINDOW_MINUTES", 15) * 60 * 1000;
const loginRateLimitMax = isTest ? LOGIN_RATE_LIMIT_MAX_TEST : int("LOGIN_RATE_LIMIT_MAX", 20);

// CORS_ORIGINS: comma-separated browser origins allowed by CORS (empty = none;
// the Vite dev server and the production reverse proxy share one origin).
const corsOrigins = (raw("CORS_ORIGINS") || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

// TRUST_PROXY: Express "trust proxy" (loopback | a hop count | a subnet list).
const trustProxy = str("TRUST_PROXY", "loopback");

// MAIL_ENABLED: send shipment emails (default false). Tests never send:
// mail stays off there and the transport is a stub (service/mail.js).
const mailEnabled = isTest ? false : bool("MAIL_ENABLED", false);

// SMTP_HOST, SMTP_PORT, SMTP_SECURE (TLS from the start, port 465),
// SMTP_USER, SMTP_PASS: the mail server. An empty SMTP_USER connects without
// authentication (an internal relay on port 25). The account only
// authenticates; mail is sent "from" the user who shipped.
// SMTP_TLS_REJECT_UNAUTHORIZED: verify the server certificate (default true).
const smtp = {
  host: str("SMTP_HOST", ""),
  port: int("SMTP_PORT", 25),
  secure: bool("SMTP_SECURE", false),
  user: str("SMTP_USER", ""),
  pass: raw("SMTP_PASS") || "",
  tlsRejectUnauthorized: bool("SMTP_TLS_REJECT_UNAUTHORIZED", true),
};

// MAIL_FROM: sender address only when the acting user has no email (then
// SMTP_USER). APP_PUBLIC_URL: the app's address for links in emails.
const mailFrom = str("MAIL_FROM", "");
const appPublicUrl = str("APP_PUBLIC_URL", "http://localhost:5173").replace(/\/+$/, "");

// STORAGE_DIR: uploaded photos and signatures (dev: D:\KExpress\storage).
// Two folders sit next to it and are created when missing:
//   <parent>\archive-storage  files of archived shipments
//   <parent>\backups          nightly backups
// Tests use scratch folders under the OS temp dir instead.
const storageRoot = path.resolve(str("STORAGE_DIR", path.join(__dirname, "..", "..", "..", "storage")));
const besideStorage = (name) => path.join(path.dirname(storageRoot), name);
const TEST_DIRS = {
  storage: path.join(os.tmpdir(), "kexpress-storage-test"),
  archiveStorage: path.join(os.tmpdir(), "kexpress-archive-storage-test"),
  backups: path.join(os.tmpdir(), "kexpress-backups-test"),
};

for (const name of [dbName, archiveName]) {
  // Used as SQL identifiers in migrations, backups and scripts.
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Invalid database name: ${name}`);
}
if (isTest && (!dbName.endsWith("_test") || !archiveName.endsWith("_test"))) {
  throw new Error(`NODE_ENV=test needs database names ending in _test (got ${dbName}, ${archiveName})`);
}

const config = {
  env,
  isTest,
  isProduction,
  port,
  db: { host: dbHost, port: dbPort, user: dbUser, password: dbPassword, name: dbName, archiveName },
  auth: {
    jwtSecret,
    accessTokenTtl,
    refreshTokenTtlDays,
    refreshCookieName: "kx_refresh",
    cookieSecure,
    bcryptRounds,
    loginRateLimitWindowMs,
    loginRateLimitMax,
  },
  corsOrigins,
  trustProxy,
  storageDir: isTest ? TEST_DIRS.storage : storageRoot,
  archiveStorageDir: isTest ? TEST_DIRS.archiveStorage : besideStorage("archive-storage"),
  // Raw size of one uploaded file before conversion (service/images.js).
  uploadMaxBytes: 10 * 1024 * 1024,
  // Raw size of a shipment PDF as sent (service/pdfFiles.js keeps 2 MB or less).
  documentUploadMaxBytes: 20 * 1024 * 1024,
  // Nightly backup of both databases and both file folders, kept 14 days.
  // sourceDir is where the API makes its backups (beside STORAGE_DIR), also
  // under NODE_ENV=test: db:restore looks bare folder names up there.
  backup: {
    dir: isTest ? TEST_DIRS.backups : besideStorage("backups"),
    sourceDir: besideStorage("backups"),
    retentionDays: 14,
  },
  // Scheduled jobs run inside the API process (server.js); never in tests.
  scheduler: { enabled: !isTest },
  mail: { enabled: mailEnabled, smtp, from: mailFrom, appPublicUrl },
};

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

// Problems with the mail settings; checked on start-up only when MAIL_ENABLED.
function mailProblems() {
  const problems = [];
  if (!smtp.host) problems.push("SMTP_HOST is not set (MAIL_ENABLED=true)");
  if (!Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535) problems.push("SMTP_PORT must be a port number");
  if (smtp.user && !smtp.pass) problems.push("SMTP_PASS is not set (SMTP_USER is)");
  if (mailFrom && !EMAIL_RE.test(mailFrom)) problems.push("MAIL_FROM must be an email address");
  if (!mailFrom && !EMAIL_RE.test(smtp.user)) problems.push("MAIL_FROM or an SMTP_USER email address is needed as the fallback sender");
  if (!/^https?:\/\/[^\s/]+/.test(appPublicUrl)) problems.push("APP_PUBLIC_URL must be an http(s) URL");
  return problems;
}

// Production fails fast and lists every problem at once. Only the variables
// above are checked; see docs/deployment.md.
function checkProduction() {
  const problems = [];
  const required = ["DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME", "DB_ARCHIVE_NAME", "JWT_SECRET", "TRUST_PROXY", "STORAGE_DIR"];
  for (const n of required) if (!has(n)) problems.push(`${n} is not set`);
  if (raw("CORS_ORIGINS") === undefined) problems.push("CORS_ORIGINS is not set (set it empty when the app and the API share one origin)");
  if (has("JWT_SECRET") && jwtSecret.length < 32) problems.push("JWT_SECRET must be at least 32 characters");
  if (raw("COOKIE_SECURE") === "false" || raw("COOKIE_SECURE") === "0") problems.push("COOKIE_SECURE cannot be false in production (serve over HTTPS)");
  if (/_test$/.test(dbName) || /_test$/.test(archiveName)) problems.push("Production database names cannot end in _test");
  if (has("STORAGE_DIR")) {
    if (!path.isAbsolute(raw("STORAGE_DIR"))) problems.push("STORAGE_DIR must be an absolute path");
    else {
      for (const dir of [config.storageDir, config.archiveStorageDir, config.backup.dir]) {
        try {
          // STORAGE_DIR itself must exist; the folders beside it are created.
          if (dir !== config.storageDir) fs.mkdirSync(dir, { recursive: true });
          fs.accessSync(dir, fs.constants.W_OK);
        } catch {
          problems.push(`${dir} does not exist or is not writable${dir === config.storageDir ? " (STORAGE_DIR)" : ""}`);
        }
      }
    }
  }
  if (mailEnabled) problems.push(...mailProblems());
  if (problems.length) throw new Error(`Production configuration is incomplete:\n  - ${problems.join("\n  - ")}`);
}

if (isProduction) checkProduction();
else if (mailEnabled && mailProblems().length) throw new Error(`Mail configuration is incomplete:\n  - ${mailProblems().join("\n  - ")}`);

if (!config.auth.jwtSecret) {
  throw new Error("JWT_SECRET is not set");
}

// Not configuration: the .env loader (for its test) and the address check.
Object.defineProperty(config, "loadDotenv", { value: loadDotenv, enumerable: false });
Object.defineProperty(config, "EMAIL_RE", { value: EMAIL_RE, enumerable: false });

module.exports = config;
