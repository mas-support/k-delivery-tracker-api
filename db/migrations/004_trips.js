// Migration 004 — driver trips (final round, part 2):
//  - menu "trips" (view/edit): ADMIN, MANAGER, RECEIVER edit; DRIVER view;
//    STAFF none.
//  - configuration: vehicles (plate, name, active) and trip_routes (name,
//    description, active) with ordered stops (trip_route_stops).
//  - trips: TRIP-{YYMMDD}-{NN} from sp_next_trip_no (one counter per trip
//    date, same row-lock pattern as sp_next_tracking_no; must run inside the
//    caller's transaction), status PLANNED -> IN_PROGRESS -> COMPLETED.
//  - trip_shipments: the shipments on a trip. Rows cascade when a shipment
//    is deleted (the archive procedure deletes archived shipments).
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const up = [
  `INSERT INTO menus (menu_key, name_en, name_th, has_view, has_edit, view_desc, edit_desc, sort_order) VALUES
    ('trips','Driver trips','รอบรถส่งของ',1,1,'ดูรอบรถ ใบคุมรถ และบันทึกจุดผ่านทั้งรอบ','สร้างรอบรถ จัดรายการเข้ารอบ เริ่มและปิดรอบ',9)`,
  `INSERT INTO role_permissions (role_code, menu_key, can_view, can_edit)
    SELECT role_code, 'trips',
           CASE WHEN role_code IN ('ADMIN','MANAGER','RECEIVER','DRIVER') THEN 1 ELSE 0 END,
           CASE WHEN role_code IN ('ADMIN','MANAGER','RECEIVER') THEN 1 ELSE 0 END
      FROM roles`,

  `CREATE TABLE vehicles (
    vehicle_id    INT UNSIGNED NOT NULL AUTO_INCREMENT,
    plate_no      VARCHAR(20)  NOT NULL,
    vehicle_name  VARCHAR(100) NOT NULL,
    is_active     TINYINT(1)   NOT NULL DEFAULT 1,
    sort_order    INT          NOT NULL DEFAULT 0,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (vehicle_id),
    UNIQUE KEY uq_vehicles_plate (plate_no)
  ) ${T}`,

  `CREATE TABLE trip_routes (
    route_id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
    route_name   VARCHAR(100) NOT NULL,
    description  VARCHAR(255) NULL,
    is_active    TINYINT(1)   NOT NULL DEFAULT 1,
    sort_order   INT          NOT NULL DEFAULT 0,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (route_id),
    UNIQUE KEY uq_trip_routes_name (route_name)
  ) ${T}`,

  `CREATE TABLE trip_route_stops (
    route_id       INT UNSIGNED      NOT NULL,
    stop_no        SMALLINT UNSIGNED NOT NULL,
    property_code  VARCHAR(20)       NOT NULL,
    PRIMARY KEY (route_id, stop_no),
    UNIQUE KEY uq_trip_route_stops_property (route_id, property_code),
    KEY ix_trip_route_stops_property (property_code),
    CONSTRAINT fk_trip_route_stops_route    FOREIGN KEY (route_id)      REFERENCES trip_routes (route_id)     ON DELETE CASCADE,
    CONSTRAINT fk_trip_route_stops_property FOREIGN KEY (property_code) REFERENCES properties (property_code) ON UPDATE CASCADE
  ) ${T}`,

  `CREATE TABLE trip_sequences (
    seq_date  DATE         NOT NULL,
    last_no   INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (seq_date)
  ) ${T}`,

  `CREATE PROCEDURE sp_next_trip_no(IN p_date DATE, OUT p_trip_no VARCHAR(20))
  BEGIN
    DECLARE v_no INT UNSIGNED;
    IF p_date IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TRIP_INVALID_DATE';
    END IF;
    INSERT INTO trip_sequences (seq_date, last_no)
    VALUES (p_date, LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1);
    SET v_no = LAST_INSERT_ID();
    IF v_no > 99 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TRIP_SEQUENCE_EXHAUSTED';
    END IF;
    SET p_trip_no = CONCAT('TRIP-', DATE_FORMAT(p_date, '%y%m%d'), '-', LPAD(v_no, 2, '0'));
  END`,

  `CREATE TABLE trips (
    trip_id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
    trip_no         VARCHAR(20)  NOT NULL COMMENT 'TRIP-{YYMMDD}-{NN}',
    trip_date       DATE         NOT NULL,
    driver_user_id  INT UNSIGNED NOT NULL,
    vehicle_id      INT UNSIGNED NOT NULL,
    route_id        INT UNSIGNED NOT NULL,
    note            VARCHAR(500) NULL,
    status          ENUM('PLANNED','IN_PROGRESS','COMPLETED') NOT NULL DEFAULT 'PLANNED',
    started_at      DATETIME     NULL,
    completed_at    DATETIME     NULL,
    created_by      INT UNSIGNED NULL,
    updated_by      INT UNSIGNED NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (trip_id),
    UNIQUE KEY uq_trips_no (trip_no),
    KEY ix_trips_date (trip_date, status),
    KEY ix_trips_driver (driver_user_id, trip_date),
    CONSTRAINT fk_trips_driver  FOREIGN KEY (driver_user_id) REFERENCES users (user_id),
    CONSTRAINT fk_trips_vehicle FOREIGN KEY (vehicle_id)     REFERENCES vehicles (vehicle_id),
    CONSTRAINT fk_trips_route   FOREIGN KEY (route_id)       REFERENCES trip_routes (route_id)
  ) ${T}`,

  `CREATE TABLE trip_shipments (
    trip_id      INT UNSIGNED    NOT NULL,
    shipment_id  BIGINT UNSIGNED NOT NULL,
    added_by     INT UNSIGNED    NULL,
    added_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (trip_id, shipment_id),
    KEY ix_trip_shipments_shipment (shipment_id),
    CONSTRAINT fk_trip_shipments_trip     FOREIGN KEY (trip_id)     REFERENCES trips (trip_id)         ON DELETE CASCADE,
    CONSTRAINT fk_trip_shipments_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id) ON DELETE CASCADE
  ) ${T}`,
];

const down = [
  `DROP TABLE IF EXISTS trip_shipments`,
  `DROP TABLE IF EXISTS trips`,
  `DROP PROCEDURE IF EXISTS sp_next_trip_no`,
  `DROP TABLE IF EXISTS trip_sequences`,
  `DROP TABLE IF EXISTS trip_route_stops`,
  `DROP TABLE IF EXISTS trip_routes`,
  `DROP TABLE IF EXISTS vehicles`,
  `DELETE FROM role_permissions WHERE menu_key = 'trips'`,
  `DELETE FROM user_permissions WHERE menu_key = 'trips'`,
  `DELETE FROM menus WHERE menu_key = 'trips'`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
