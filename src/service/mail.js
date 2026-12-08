// The SMTP transport (nodemailer). SMTP_USER / SMTP_PASS only authenticate;
// an empty SMTP_USER connects without authentication (internal relay, port
// 25). Under NODE_ENV=test nothing is ever sent: the transport is a stub
// (setTransport) or nodemailer's JSON transport.
const nodemailer = require("nodemailer");
const config = require("../config/env");

// nodemailer options from config.mail.smtp.
function transportOptions(smtp = config.mail.smtp) {
  const options = {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    tls: { rejectUnauthorized: smtp.tlsRejectUnauthorized },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  };
  if (smtp.user) options.auth = { user: smtp.user, pass: smtp.pass };
  return options;
}

let transport = null;

function getTransport() {
  if (!transport) transport = config.isTest ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(transportOptions());
  return transport;
}

// Tests only: replace the transport (e.g. { sendMail: async (msg) => ... }).
function setTransport(t) {
  if (!config.isTest) throw new Error("setTransport is for tests only");
  transport = t;
}

const sendMail = (message) => getTransport().sendMail(message);

module.exports = { transportOptions, setTransport, sendMail };
