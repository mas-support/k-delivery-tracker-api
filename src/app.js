const config = require("./config/env");
const express = require("express");
const helmet = require("helmet");
const routes = require("./routes/routes");
const { notFoundHandler, errorHandler } = require("./middlewares/errorHandler");

// The Express app. server.js starts it on PORT; the tests use it through
// Supertest without opening a port.
const app = express();

function trustProxyValue(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}
app.set("trust proxy", trustProxyValue(config.trustProxy));

app.use(helmet());

// CORS: only the listed origins, with credentials (the refresh cookie). An
// empty CORS_ORIGINS allows none — unlike e-assets-api, where empty meant any.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// 1 MB: a shipment of 100 items with long Thai text fits (multipart actions
// put the same JSON in their `payload` field, middlewares/uploadMiddleware.js).
app.use(express.json({ limit: "1mb" }));

// API responses carry personal data and tokens: never cache them.
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api", routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
