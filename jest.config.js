module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  globalSetup: "<rootDir>/tests/globalSetup.js",
  // Runs in every test file before anything else: NODE_ENV=test, _test DBs only.
  setupFiles: ["<rootDir>/tests/testDbGuard.js"],
  testTimeout: 30000,
};
