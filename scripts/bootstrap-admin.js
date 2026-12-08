// Production bootstrap: creates the first ADMIN when no active ADMIN exists;
// otherwise does nothing. Safe to run repeatedly.
//   npm run bootstrap:admin -- --username <name> --first-name <name>
//                              [--last-name <name>] [--desk <property code, default KJ>]
//                              [--department <department name>]
// The password is prompted for (twice, not echoed); with stdin not a
// terminal it is read from the first line of stdin. The new admin must
// change the password at first login (must_change_password = 1).
// Runs on the API's own pool and user service (one transaction).
const readline = require("readline");
const Joi = require("joi");
const pool = require("../src/config/database");
const { getConnection } = require("../src/models/query");
const userModels = require("../src/models/users/userModels");
const departmentModels = require("../src/models/config/departmentModels");
const { validateBody, validationFailed } = require("../src/validations/common");
const { passwordSchema } = require("../src/service/passwords");
const { createUser } = require("../src/service/users");

const inputSchema = Joi.object({
  username: Joi.string().trim().lowercase().pattern(/^[a-z0-9._-]{3,30}$/).required(),
  password: passwordSchema.required(),
  firstName: Joi.string().trim().min(1).max(100).required(),
  lastName: Joi.string().trim().max(100).allow(""),
  desk: Joi.string().trim().uppercase().max(20).default("KJ"),
  department: Joi.string().trim().max(100).allow(""),
});

const OPTIONS = { "--username": "username", "--first-name": "firstName", "--last-name": "lastName", "--desk": "desk", "--department": "department" };
const USAGE = "Usage: npm run bootstrap:admin -- --username <name> --first-name <name> [--last-name <name>] [--desk <code>] [--department <name>]";

// ["--username", "a", "--desk=CP"] -> { username: "a", desk: "CP" }
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    const key = OPTIONS[flag];
    if (!key) throw new Error(`Unknown argument ${argv[i]}\n${USAGE}`);
    const value = inline !== undefined ? inline : argv[(i += 1)];
    if (value === undefined) throw new Error(`${flag} needs a value\n${USAGE}`);
    out[key] = value;
  }
  return out;
}

// Reads one line without echoing it (a terminal), or the next stdin line.
function askHidden(rl, question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) return rl.once("line", resolve);
    process.stdout.write(question);
    const write = rl._writeToOutput;
    rl._writeToOutput = () => {};
    rl.question("", (answer) => {
      rl._writeToOutput = write;
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function promptPassword() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
  try {
    const first = await askHidden(rl, "Password for the new ADMIN: ");
    if (process.stdin.isTTY && (await askHidden(rl, "Repeat the password: ")) !== first) throw new Error("The passwords do not match");
    return first;
  } finally {
    rl.close();
  }
}

async function bootstrapAdmin(input, log = console.log) {
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    // Lock the ADMIN rows so two concurrent runs cannot both create one.
    const admins = await userModels.lockActiveAdminsDB(conn);
    if (admins.length) {
      await conn.commit();
      log(`An active ADMIN already exists (${admins.length}); nothing to do.`);
      return null;
    }
    const given = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ""));
    const { value: v, errors } = validateBody(inputSchema, given);
    if (errors) throw validationFailed(errors);

    let departmentId = null;
    if (v.department) {
      departmentId = await departmentModels.getDepartmentIdByNameDB(v.department, conn);
      if (!departmentId) throw new Error(`Unknown department: ${v.department}`);
    }
    const created = await createUser(conn, null, null, {
      username: v.username,
      password: v.password,
      firstName: v.firstName,
      lastName: v.lastName || null,
      departmentId,
      deskPropertyCode: v.desk,
      roleCode: "ADMIN",
      isActive: true,
      mustChangePassword: true,
    });
    await conn.commit();
    log(`Created ADMIN ${created.username} (${created.authId}); the password must be changed at first login.`);
    return created;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { bootstrapAdmin, parseArgs };

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    if (!args.username || !args.firstName) throw new Error(USAGE);
    return bootstrapAdmin({ ...args, password: await promptPassword() });
  })()
    .catch((err) => {
      console.error(err.details ? { message: err.message, details: err.details } : err.message || err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
