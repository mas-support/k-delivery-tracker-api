// Migration 012 — "เริ่มขนส่ง" (dispatch): shipment_events.event_type gains
// DISPATCHED (SHIPPED -> IN_TRANSIT at the origin), in both databases.
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const config = require("../../src/config/env");

const A = "`" + config.db.archiveName + "`";

const EVENTS_OLD = "'CREATED','SHIPPED','CHECKPOINT','RECEIVED','PARTIAL_RECEIVED','RETURN_REQUESTED','RETURN_CHECKPOINT','RETURNED','CANCELLED','NOTE','UPDATED'";
const EVENTS_NEW = `${EVENTS_OLD},'DISPATCHED'`;

const up = [
  `ALTER TABLE shipment_events MODIFY event_type ENUM(${EVENTS_NEW}) NOT NULL`,
  `ALTER TABLE ${A}.shipment_events MODIFY event_type ENUM(${EVENTS_NEW}) NOT NULL`,
];

// down() fails while DISPATCHED events exist (the enum cannot shrink over them).
const down = [
  `ALTER TABLE ${A}.shipment_events MODIFY event_type ENUM(${EVENTS_OLD}) NOT NULL`,
  `ALTER TABLE shipment_events MODIFY event_type ENUM(${EVENTS_OLD}) NOT NULL`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
