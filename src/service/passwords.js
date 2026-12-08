const bcrypt = require("bcrypt");
const Joi = require("joi");
const config = require("../config/env");

// No minimum length: any non-empty password (Joi rejects "" as empty); the
// value is never trimmed. bcrypt only uses the first 72 bytes; longer input
// would be silently cut.
const MAX_BYTES = 72;

const passwordSchema = Joi.string()
  .max(MAX_BYTES)
  .custom((value, helpers) => (Buffer.byteLength(value, "utf8") > MAX_BYTES ? helpers.error("string.maxBytes") : value))
  .messages({
    "string.maxBytes": `Password must be at most ${MAX_BYTES} bytes`,
  });

function hashPassword(plain) {
  return bcrypt.hash(String(plain), config.auth.bcryptRounds);
}

function verifyPassword(plain, hash) {
  return bcrypt.compare(String(plain), hash);
}

// Compared against when the username is unknown, so that path costs the same
// time as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", config.auth.bcryptRounds);

module.exports = { passwordSchema, hashPassword, verifyPassword, DUMMY_HASH };
