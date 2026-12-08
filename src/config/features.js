// Hardcoded feature switches (no env variable). Read the property at request
// time, so a test can override it; nothing outside tests/ writes to this.
module.exports = {
  // "ข้อมูลของฉัน": own profile and voluntary password change.
  SELF_PROFILE_ENABLED: true,
};
