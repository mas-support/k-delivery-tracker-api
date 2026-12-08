// pm2: one API process in fork mode (the scheduler runs inside it).
//   Development: settings from k-express-api/.env (env only sets NODE_ENV).
//   Production:  pm2 start ecosystem.config.js --env production
//                env_production holds every variable the API reads; fill the
//                placeholders on the server only, never commit real values.
//                .env, if present, never overrides these (src/config/env.js).
// DB_NAME_TEST / DB_ARCHIVE_NAME_TEST are for npm test only and not listed.
module.exports = {
  apps: [
    {
      name: "k-express-api",
      script: "server.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: "development",
      },
      env_production: {
        NODE_ENV: "production",
        PORT: "",
        DB_HOST: "",
        DB_PORT: "",
        DB_USER: "",
        DB_PASSWORD: "",
        DB_NAME: "",
        DB_ARCHIVE_NAME: "",
        JWT_SECRET: "",
        ACCESS_TOKEN_TTL: "",
        REFRESH_TOKEN_TTL_DAYS: "",
        COOKIE_SECURE: "",
        BCRYPT_ROUNDS: "",
        LOGIN_RATE_LIMIT_WINDOW_MINUTES: "",
        LOGIN_RATE_LIMIT_MAX: "",
        CORS_ORIGINS: "",
        TRUST_PROXY: "",
        STORAGE_DIR: "",
        MAIL_ENABLED: "",
        SMTP_HOST: "",
        SMTP_PORT: "",
        SMTP_SECURE: "",
        SMTP_USER: "",
        SMTP_PASS: "",
        SMTP_TLS_REJECT_UNAUTHORIZED: "",
        MAIL_FROM: "",
        APP_PUBLIC_URL: "",
      },
    },
  ],
};
