// Migration 001 — reproduces D:\KExpress\kj_express_schema.sql as it stands:
// tables, views, procedures, the archive database and the reference data, but
// not the first-administrator insert (see scripts/bootstrap-admin.js and the
// dev seeds). The main database is the connection's database; the archive
// database name comes from config, so the test run never touches dev.
// No DELIMITER: each CREATE PROCEDURE is one statement sent on its own.
const config = require("../../src/config/env");

const A = "`" + config.db.archiveName + "`";
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const up = [
  // ---- 1. Master data -------------------------------------------------------
  `CREATE TABLE IF NOT EXISTS properties (
    property_code   VARCHAR(20)  NOT NULL,
    property_name   VARCHAR(100) NOT NULL,
    remark          VARCHAR(255) NULL,
    is_active       TINYINT(1)   NOT NULL DEFAULT 1,
    sort_order      INT          NOT NULL DEFAULT 0,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (property_code)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS departments (
    department_id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
    department_name VARCHAR(100) NOT NULL,
    is_active       TINYINT(1)   NOT NULL DEFAULT 1,
    sort_order      INT          NOT NULL DEFAULT 0,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (department_id),
    UNIQUE KEY uq_departments_name (department_name)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS units (
    unit_name   VARCHAR(30) NOT NULL,
    sort_order  INT         NOT NULL DEFAULT 0,
    is_active   TINYINT(1)  NOT NULL DEFAULT 1,
    PRIMARY KEY (unit_name)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS return_reasons (
    reason_code    VARCHAR(30)  NOT NULL,
    reason_name    VARCHAR(150) NOT NULL,
    requires_note  TINYINT(1)   NOT NULL DEFAULT 0,
    sort_order     INT          NOT NULL DEFAULT 0,
    is_active      TINYINT(1)   NOT NULL DEFAULT 1,
    PRIMARY KEY (reason_code)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    setting_key    VARCHAR(50)  NOT NULL,
    setting_value  VARCHAR(255) NOT NULL,
    description    VARCHAR(255) NULL,
    updated_by     INT UNSIGNED NULL,
    updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (setting_key)
  ) ${T}`,

  // ---- 2. Authorization: menus, roles, permissions ---------------------------
  `CREATE TABLE IF NOT EXISTS menus (
    menu_key    VARCHAR(30)  NOT NULL,
    name_en     VARCHAR(60)  NOT NULL,
    name_th     VARCHAR(100) NOT NULL,
    has_view    TINYINT(1)   NOT NULL DEFAULT 1,
    has_edit    TINYINT(1)   NOT NULL DEFAULT 1,
    view_desc   VARCHAR(255) NULL,
    edit_desc   VARCHAR(255) NULL,
    sort_order  INT          NOT NULL DEFAULT 0,
    PRIMARY KEY (menu_key)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS roles (
    role_code    VARCHAR(20)  NOT NULL,
    role_name    VARCHAR(100) NOT NULL,
    description  VARCHAR(255) NULL,
    is_active    TINYINT(1)   NOT NULL DEFAULT 1,
    created_by   INT UNSIGNED NULL,
    updated_by   INT UNSIGNED NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (role_code)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS role_permissions (
    role_code  VARCHAR(20) NOT NULL,
    menu_key   VARCHAR(30) NOT NULL,
    can_view   TINYINT(1)  NOT NULL DEFAULT 0,
    can_edit   TINYINT(1)  NOT NULL DEFAULT 0,
    PRIMARY KEY (role_code, menu_key),
    KEY ix_role_permissions_menu (menu_key),
    CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_code) REFERENCES roles (role_code) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_role_permissions_menu FOREIGN KEY (menu_key)  REFERENCES menus (menu_key)  ON UPDATE CASCADE ON DELETE CASCADE
  ) ${T}`,

  // ---- 3. Users and property access -----------------------------------------
  `CREATE TABLE IF NOT EXISTS users (
    user_id                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
    auth_id                 VARCHAR(20)  NOT NULL COMMENT 'Authentication ID shown on the user screen',
    username                VARCHAR(50)  NOT NULL,
    password_hash           VARCHAR(255) NOT NULL COMMENT 'bcrypt hash, never plain text',
    first_name              VARCHAR(100) NOT NULL,
    last_name               VARCHAR(100) NULL,
    department_id           INT UNSIGNED NULL,
    desk_property_code      VARCHAR(20)  NOT NULL COMMENT 'Home property; always in the access scope',
    role_code               VARCHAR(20)  NOT NULL,
    use_custom_permissions  TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = use user_permissions instead of role_permissions',
    send_scope              ENUM('ALL','SELECTED') NOT NULL DEFAULT 'ALL'      COMMENT 'Destinations allowed when creating a shipment',
    access_scope            ENUM('ALL','SELECTED') NOT NULL DEFAULT 'SELECTED' COMMENT 'Properties whose shipments the user can view and receive',
    is_active               TINYINT(1)   NOT NULL DEFAULT 1,
    must_change_password    TINYINT(1)   NOT NULL DEFAULT 1,
    failed_login_count      INT          NOT NULL DEFAULT 0,
    locked_until            DATETIME     NULL,
    last_login_at           DATETIME     NULL,
    password_changed_at     DATETIME     NULL,
    created_by              INT UNSIGNED NULL,
    updated_by              INT UNSIGNED NULL,
    created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id),
    UNIQUE KEY uq_users_auth_id (auth_id),
    UNIQUE KEY uq_users_username (username),
    KEY ix_users_role (role_code),
    KEY ix_users_desk (desk_property_code),
    KEY ix_users_department (department_id),
    CONSTRAINT fk_users_role       FOREIGN KEY (role_code)          REFERENCES roles (role_code)          ON UPDATE CASCADE,
    CONSTRAINT fk_users_desk       FOREIGN KEY (desk_property_code) REFERENCES properties (property_code) ON UPDATE CASCADE,
    CONSTRAINT fk_users_department FOREIGN KEY (department_id)      REFERENCES departments (department_id) ON DELETE SET NULL
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS user_permissions (
    user_id   INT UNSIGNED NOT NULL,
    menu_key  VARCHAR(30)  NOT NULL,
    can_view  TINYINT(1)   NOT NULL DEFAULT 0,
    can_edit  TINYINT(1)   NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, menu_key),
    KEY ix_user_permissions_menu (menu_key),
    CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id)  REFERENCES users (user_id)  ON DELETE CASCADE,
    CONSTRAINT fk_user_permissions_menu FOREIGN KEY (menu_key) REFERENCES menus (menu_key) ON UPDATE CASCADE ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS user_send_properties (
    user_id        INT UNSIGNED NOT NULL,
    property_code  VARCHAR(20)  NOT NULL,
    PRIMARY KEY (user_id, property_code),
    KEY ix_user_send_property (property_code),
    CONSTRAINT fk_user_send_user     FOREIGN KEY (user_id)       REFERENCES users (user_id)            ON DELETE CASCADE,
    CONSTRAINT fk_user_send_property FOREIGN KEY (property_code) REFERENCES properties (property_code) ON UPDATE CASCADE ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS user_access_properties (
    user_id        INT UNSIGNED NOT NULL,
    property_code  VARCHAR(20)  NOT NULL,
    PRIMARY KEY (user_id, property_code),
    KEY ix_user_access_property (property_code),
    CONSTRAINT fk_user_access_user     FOREIGN KEY (user_id)       REFERENCES users (user_id)            ON DELETE CASCADE,
    CONSTRAINT fk_user_access_property FOREIGN KEY (property_code) REFERENCES properties (property_code) ON UPDATE CASCADE ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS user_sessions (
    session_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      INT UNSIGNED    NOT NULL,
    token_hash   CHAR(64)        NOT NULL,
    ip_address   VARCHAR(45)     NULL,
    user_agent   VARCHAR(255)    NULL,
    created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at   DATETIME        NOT NULL,
    revoked_at   DATETIME        NULL,
    PRIMARY KEY (session_id),
    UNIQUE KEY uq_user_sessions_token (token_hash),
    KEY ix_user_sessions_user (user_id, expires_at),
    CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
  ) ${T}`,

  // ---- 4. Shipments ---------------------------------------------------------
  `CREATE TABLE IF NOT EXISTS tracking_sequences (
    seq_date  DATE         NOT NULL,
    last_no   INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (seq_date)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS shipments (
    shipment_id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    tracking_no             VARCHAR(20)  NOT NULL COMMENT 'KJ-YYMMDD-NNNN',
    origin_property_code    VARCHAR(20)  NOT NULL,
    dest_property_code      VARCHAR(20)  NOT NULL,
    sender_department_id    INT UNSIGNED NULL,
    sender_name             VARCHAR(150) NOT NULL,
    sender_user_id          INT UNSIGNED NULL COMMENT 'User who created the shipment',
    receiver_department_id  INT UNSIGNED NULL,
    receiver_name           VARCHAR(150) NOT NULL,
    status                  ENUM('DRAFT','SHIPPED','IN_TRANSIT','RECEIVED','PARTIAL','RETURNING','RETURNED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
    priority                ENUM('NORMAL','URGENT') NOT NULL DEFAULT 'NORMAL',
    is_fragile              TINYINT(1)   NOT NULL DEFAULT 0,
    due_date                DATE         NULL COMMENT 'Expected arrival',
    note                    TEXT         NULL COMMENT 'Note to receiver',
    return_reason_code      VARCHAR(30)  NULL,
    return_reason_text      VARCHAR(500) NULL,
    shipped_at              DATETIME     NULL,
    received_at             DATETIME     NULL,
    received_by             INT UNSIGNED NULL,
    return_requested_at     DATETIME     NULL,
    returned_at             DATETIME     NULL,
    cancelled_at            DATETIME     NULL,
    completed_at            DATETIME     NULL COMMENT 'Set when status becomes RECEIVED/PARTIAL/RETURNED/CANCELLED; archive clock',
    created_by              INT UNSIGNED NULL,
    updated_by              INT UNSIGNED NULL,
    created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (shipment_id),
    UNIQUE KEY uq_shipments_tracking (tracking_no),
    KEY ix_shipments_dest_status   (dest_property_code, status, created_at),
    KEY ix_shipments_origin_status (origin_property_code, status, created_at),
    KEY ix_shipments_status_due    (status, due_date),
    KEY ix_shipments_created       (created_at),
    KEY ix_shipments_completed     (completed_at),
    KEY ix_shipments_sender_name   (sender_name),
    KEY ix_shipments_receiver_name (receiver_name),
    CONSTRAINT fk_shipments_origin   FOREIGN KEY (origin_property_code)   REFERENCES properties (property_code)  ON UPDATE CASCADE,
    CONSTRAINT fk_shipments_dest     FOREIGN KEY (dest_property_code)     REFERENCES properties (property_code)  ON UPDATE CASCADE,
    CONSTRAINT fk_shipments_sdept    FOREIGN KEY (sender_department_id)   REFERENCES departments (department_id) ON DELETE SET NULL,
    CONSTRAINT fk_shipments_rdept    FOREIGN KEY (receiver_department_id) REFERENCES departments (department_id) ON DELETE SET NULL,
    CONSTRAINT fk_shipments_sender   FOREIGN KEY (sender_user_id)         REFERENCES users (user_id)             ON DELETE SET NULL,
    CONSTRAINT fk_shipments_reason   FOREIGN KEY (return_reason_code)     REFERENCES return_reasons (reason_code) ON UPDATE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS shipment_items (
    item_id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shipment_id     BIGINT UNSIGNED NOT NULL,
    line_no         SMALLINT UNSIGNED NOT NULL,
    item_name       VARCHAR(255)  NOT NULL,
    quantity        DECIMAL(12,2) NOT NULL COMMENT 'Allows fractions, e.g. 20.5 yards',
    unit            VARCHAR(30)   NOT NULL COMMENT 'Free text; suggestions from units',
    usage_location  VARCHAR(255)  NULL COMMENT 'Where the item will be used at the destination',
    note            VARCHAR(500)  NULL COMMENT 'Note for this item',
    received_qty    DECIMAL(12,2) NULL COMMENT 'Filled on receipt; less than quantity = PARTIAL',
    created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (item_id),
    UNIQUE KEY uq_shipment_items_line (shipment_id, line_no),
    CONSTRAINT fk_shipment_items_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS shipment_events (
    event_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shipment_id    BIGINT UNSIGNED NOT NULL,
    event_type     ENUM('CREATED','SHIPPED','CHECKPOINT','RECEIVED','PARTIAL_RECEIVED','RETURN_REQUESTED','RETURN_CHECKPOINT','RETURNED','CANCELLED','NOTE') NOT NULL,
    status_after   ENUM('DRAFT','SHIPPED','IN_TRANSIT','RECEIVED','PARTIAL','RETURNING','RETURNED','CANCELLED') NOT NULL,
    property_code  VARCHAR(20)  NULL COMMENT 'Set when the event happens at a property',
    location_text  VARCHAR(255) NOT NULL COMMENT 'Display location, e.g. checkpoint name',
    user_id        INT UNSIGNED NULL,
    actor_name     VARCHAR(150) NOT NULL COMMENT 'Name snapshot at the time of the event',
    note           VARCHAR(1000) NULL,
    created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id),
    KEY ix_shipment_events_shipment (shipment_id, created_at),
    KEY ix_shipment_events_property (property_code, created_at),
    CONSTRAINT fk_shipment_events_shipment FOREIGN KEY (shipment_id)   REFERENCES shipments (shipment_id)    ON DELETE CASCADE,
    CONSTRAINT fk_shipment_events_property FOREIGN KEY (property_code) REFERENCES properties (property_code) ON UPDATE CASCADE,
    CONSTRAINT fk_shipment_events_user     FOREIGN KEY (user_id)       REFERENCES users (user_id)            ON DELETE SET NULL
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS shipment_attachments (
    attachment_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shipment_id    BIGINT UNSIGNED NOT NULL,
    item_id        BIGINT UNSIGNED NULL,
    event_id       BIGINT UNSIGNED NULL,
    kind           ENUM('ITEM_PHOTO','DAMAGE_PHOTO','SIGNATURE','DOCUMENT') NOT NULL,
    file_path      VARCHAR(500) NOT NULL,
    file_name      VARCHAR(255) NOT NULL,
    mime_type      VARCHAR(100) NOT NULL,
    size_bytes     INT UNSIGNED NOT NULL,
    uploaded_by    INT UNSIGNED NULL,
    uploaded_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (attachment_id),
    KEY ix_shipment_attachments_shipment (shipment_id),
    KEY ix_shipment_attachments_item (item_id),
    KEY ix_shipment_attachments_event (event_id),
    CONSTRAINT fk_shipment_attachments_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id)    ON DELETE CASCADE,
    CONSTRAINT fk_shipment_attachments_item     FOREIGN KEY (item_id)     REFERENCES shipment_items (item_id)   ON DELETE CASCADE,
    CONSTRAINT fk_shipment_attachments_event    FOREIGN KEY (event_id)    REFERENCES shipment_events (event_id) ON DELETE CASCADE,
    CONSTRAINT fk_shipment_attachments_user     FOREIGN KEY (uploaded_by) REFERENCES users (user_id)            ON DELETE SET NULL
  ) ${T}`,

  // ---- 5. Archive runs and audit log ----------------------------------------
  `CREATE TABLE IF NOT EXISTS archive_runs (
    run_id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    started_at       DATETIME     NOT NULL,
    finished_at      DATETIME     NULL,
    status           ENUM('RUNNING','SUCCESS','FAILED') NOT NULL DEFAULT 'RUNNING',
    retention_days   INT          NOT NULL,
    shipments_moved  INT          NOT NULL DEFAULT 0,
    error_message    VARCHAR(1000) NULL,
    triggered_by     INT UNSIGNED NULL COMMENT 'NULL = scheduled job',
    PRIMARY KEY (run_id),
    KEY ix_archive_runs_started (started_at)
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      INT UNSIGNED NULL,
    action       VARCHAR(50)  NOT NULL COMMENT 'e.g. LOGIN, LOGIN_FAILED, USER_UPDATE, ROLE_UPDATE, PASSWORD_RESET',
    entity_type  VARCHAR(30)  NULL,
    entity_id    VARCHAR(50)  NULL,
    detail       TEXT         NULL COMMENT 'JSON text with before/after values',
    ip_address   VARCHAR(45)  NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (audit_id),
    KEY ix_audit_logs_user (user_id, created_at),
    KEY ix_audit_logs_entity (entity_type, entity_id),
    KEY ix_audit_logs_created (created_at)
  ) ${T}`,

  // ---- 6. Views -------------------------------------------------------------
  `CREATE OR REPLACE VIEW v_user_effective_permissions AS
  SELECT
    u.user_id,
    m.menu_key,
    CASE WHEN u.use_custom_permissions = 1 THEN COALESCE(up.can_view, 0) ELSE COALESCE(rp.can_view, 0) END AS can_view,
    CASE WHEN u.use_custom_permissions = 1 THEN COALESCE(up.can_edit, 0) ELSE COALESCE(rp.can_edit, 0) END AS can_edit
  FROM users u
  CROSS JOIN menus m
  LEFT JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.menu_key = m.menu_key
  LEFT JOIN user_permissions up ON up.user_id = u.user_id AND up.menu_key = m.menu_key`,

  `CREATE OR REPLACE VIEW v_user_access_properties AS
  SELECT u.user_id, p.property_code
  FROM users u
  JOIN properties p ON p.is_active = 1
  WHERE u.access_scope = 'ALL'
     OR p.property_code = u.desk_property_code
     OR EXISTS (SELECT 1 FROM user_access_properties a WHERE a.user_id = u.user_id AND a.property_code = p.property_code)`,

  `CREATE OR REPLACE VIEW v_user_send_properties AS
  SELECT u.user_id, p.property_code
  FROM users u
  JOIN properties p ON p.is_active = 1
  WHERE u.send_scope = 'ALL'
     OR EXISTS (SELECT 1 FROM user_send_properties s WHERE s.user_id = u.user_id AND s.property_code = p.property_code)`,

  // ---- 7. Archive database (same structure + archive columns, no FKs) --------
  `CREATE DATABASE IF NOT EXISTS ${A} DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS ${A}.shipments            LIKE shipments`,
  `CREATE TABLE IF NOT EXISTS ${A}.shipment_items       LIKE shipment_items`,
  `CREATE TABLE IF NOT EXISTS ${A}.shipment_events      LIKE shipment_events`,
  `CREATE TABLE IF NOT EXISTS ${A}.shipment_attachments LIKE shipment_attachments`,
  `ALTER TABLE ${A}.shipments
    ADD COLUMN archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN archive_run_id BIGINT UNSIGNED NULL,
    ADD KEY ix_archive_shipments_run (archive_run_id)`,
  `ALTER TABLE ${A}.shipment_items
    ADD COLUMN archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN archive_run_id BIGINT UNSIGNED NULL`,
  `ALTER TABLE ${A}.shipment_events
    ADD COLUMN archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN archive_run_id BIGINT UNSIGNED NULL`,
  `ALTER TABLE ${A}.shipment_attachments
    ADD COLUMN archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN archive_run_id BIGINT UNSIGNED NULL`,

  // ---- 8. Stored procedures -------------------------------------------------
  `DROP PROCEDURE IF EXISTS sp_next_tracking_no`,
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,

  `CREATE PROCEDURE sp_next_tracking_no(OUT p_tracking_no VARCHAR(20))
  BEGIN
    INSERT INTO tracking_sequences (seq_date, last_no)
    VALUES (CURDATE(), LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1);

    SET p_tracking_no = CONCAT('KJ-', DATE_FORMAT(CURDATE(), '%y%m%d'), '-', LPAD(LAST_INSERT_ID(), 4, '0'));
  END`,

  `CREATE PROCEDURE sp_archive_completed_shipments(IN p_days INT, IN p_triggered_by INT UNSIGNED)
  BEGIN
    DECLARE v_run_id BIGINT UNSIGNED DEFAULT NULL;
    DECLARE v_count INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
      ROLLBACK;
      UPDATE archive_runs
         SET status = 'FAILED', finished_at = NOW(), error_message = 'SQL error during archive; see server log'
       WHERE run_id = v_run_id;
      RESIGNAL;
    END;

    INSERT INTO archive_runs (started_at, status, retention_days, triggered_by)
    VALUES (NOW(), 'RUNNING', p_days, p_triggered_by);
    SET v_run_id = LAST_INSERT_ID();

    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;
    CREATE TEMPORARY TABLE tmp_archive_ids (shipment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=MEMORY;

    INSERT INTO tmp_archive_ids (shipment_id)
    SELECT shipment_id
      FROM shipments
     WHERE status IN ('RECEIVED','PARTIAL','RETURNED','CANCELLED')
       AND completed_at IS NOT NULL
       AND completed_at < NOW() - INTERVAL p_days DAY;

    SELECT COUNT(*) INTO v_count FROM tmp_archive_ids;

    START TRANSACTION;

    INSERT INTO ${A}.shipments
    SELECT s.*, NOW(), v_run_id FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;

    INSERT INTO ${A}.shipment_items
    SELECT i.*, NOW(), v_run_id FROM shipment_items i JOIN tmp_archive_ids t ON t.shipment_id = i.shipment_id;

    INSERT INTO ${A}.shipment_events
    SELECT e.*, NOW(), v_run_id FROM shipment_events e JOIN tmp_archive_ids t ON t.shipment_id = e.shipment_id;

    INSERT INTO ${A}.shipment_attachments
    SELECT a.*, NOW(), v_run_id FROM shipment_attachments a JOIN tmp_archive_ids t ON t.shipment_id = a.shipment_id;

    DELETE s FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;

    COMMIT;

    UPDATE archive_runs
       SET status = 'SUCCESS', finished_at = NOW(), shipments_moved = v_count
     WHERE run_id = v_run_id;

    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;

    SELECT v_run_id AS run_id, v_count AS shipments_moved;
  END`,

  // ---- 9. Reference data (the schema's seed section, minus the admin user) --
  `INSERT IGNORE INTO properties (property_code, property_name) VALUES
    ('304','KANTARY 304'),('AY3','CLASSIC KAMEO AYUTTHAYA'),('AYU','KANTARY HOTEL AYUTAYA'),('BCH','KANTARY BANCHANG'),
    ('BFH','BIG FAT HEN'),('BI','KANTARY BAY PHUKET'),('BJ','บางจาก'),('BL','BL HUA'),('BLH','BLH'),
    ('BPK','KAMEO HOTEL BANGPAKONG'),('CBH','CHUBBY HEN'),('CF','CAPE FAN SAMUI'),('CH','CAPE HOUSE'),
    ('CHM','KANTARY HILL CHIANGMAI'),('CP','CAPE PANWA PHUKET'),('CR','CAPE RACHA'),('HHA','CAPE NIDHRA HUAHIN'),
    ('JG','JOHN GRAY\\'S SEA CANOE'),('KAL','KANTARY BEACH KHAOLAK'),('KBB','KANTARYHOTEL KABINBURI'),('KH','KANTARY HOUSE'),
    ('KJ','KASEMKIJ'),('KOR','KANTARY KORAT'),('KR','KAMEO HOUSE SRIRACHA'),('KSC','SOMEWHERE KOH SI CHANG'),
    ('KT','KANTUS HOTEL TECH'),('KV','KARAVEL HOUSE SRIRACHA'),('KYN','CAPE KUDU'),('MAS','MAS-COM'),('MH','MAGUIDE HUA'),
    ('MNH','M & H MANUFACTURING CO.,LTD.'),('ODS','CAPE ODYSSEY'),('PJ','PROJECT'),('PT','INDOCHAINA'),('RPE','RPE'),
    ('RY3','KAMEO GRAND RAYONG'),('RYG','KANTARY BAY RAYONG'),('RYO','CLASSIC KAMEO RAYONG'),('SRC','KANTARY BAY SRIRACHA'),
    ('TSPCA','TSPCA')`,

  `INSERT IGNORE INTO departments (department_name, sort_order) VALUES
    ('ฝ่ายไอที',1),('ฝ่ายแม่บ้าน',2),('ฝ่ายจัดซื้อ',3),('ฝ่ายบัญชี',4),('ฝ่ายบุคคล',5),
    ('ฝ่ายขาย',6),('ฝ่ายช่าง',7),('ฝ่ายอาหารและเครื่องดื่ม',8),('ฝ่ายขนส่ง',9)`,

  `INSERT IGNORE INTO units (unit_name, sort_order) VALUES
    ('ชิ้น',1),('ใบ',2),('กล่อง',3),('แฟ้ม',4),('ซอง',5),('ชุด',6),('เครื่อง',7),('ม้วน',8),('หลา',9),('เมตร',10),('กิโลกรัม',11)`,

  `INSERT IGNORE INTO return_reasons (reason_code, reason_name, requires_note, sort_order) VALUES
    ('RECEIVER_ABSENT','ผู้รับไม่อยู่หรือย้ายแผนก',0,1),
    ('WRONG_PROPERTY','ส่งผิดที่ทำการ',0,2),
    ('DAMAGED','ของเสียหายระหว่างขนส่ง',0,3),
    ('MISMATCH','รายการไม่ตรงกับเอกสาร',0,4),
    ('OTHER','อื่น ๆ',1,5)`,

  `INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
    ('archive_retention_days','90','Days after completion before a shipment moves to the archive'),
    ('archive_run_time','02:00','Daily archive job time (Asia/Bangkok)'),
    ('tracking_prefix','KJ','Tracking number prefix'),
    ('login_max_failed','5','Failed logins before the account is locked'),
    ('login_lock_minutes','15','Lock duration after too many failed logins')`,

  `INSERT IGNORE INTO menus (menu_key, name_en, name_th, has_view, has_edit, view_desc, edit_desc, sort_order) VALUES
    ('dashboard','Dashboard','แดชบอร์ด',1,0,'ภาพรวมของที่ทำการที่ดูแล',NULL,1),
    ('create','Create shipment','สร้างรายการส่ง',0,1,NULL,'สร้างรายการ บันทึกฉบับร่าง และส่งออก',2),
    ('inbound','Inbound','ของเข้า',1,1,'ดูของที่ส่งมา','ยืนยันรับของ และตีกลับต้นทาง',3),
    ('outbound','Outbound','ของออก',1,1,'ดูของที่ส่งออก','ส่งออกฉบับร่าง ยกเลิก และยืนยันรับคืน',4),
    ('track','Tracking','ค้นหาและติดตาม',1,1,'ค้นหาและดูความเคลื่อนไหว','บันทึกจุดผ่านระหว่างทาง',5),
    ('reports','Reports','รายงาน',1,0,'ดูรายงานสรุป',NULL,6),
    ('users','Users & roles','ผู้ใช้และสิทธิ์',1,1,'ดูรายชื่อผู้ใช้และกลุ่มสิทธิ์','เพิ่มและแก้ไขผู้ใช้ กลุ่มสิทธิ์ และการเข้าถึงที่ทำการ',7),
    ('settings','Settings & archive','ตั้งค่าและเก็บถาวร',1,1,'ดูข้อมูลที่ทำการและงานเก็บถาวร','แก้เวลาและรันงานเก็บถาวร',8)`,

  `INSERT IGNORE INTO roles (role_code, role_name, description) VALUES
    ('ADMIN','ผู้ดูแลระบบ','ใช้งานได้ทุกเมนู รวมถึงจัดการผู้ใช้และตั้งค่า'),
    ('MANAGER','หัวหน้าแผนก','ส่ง รับ ตีกลับ และดูรายงาน'),
    ('RECEIVER','ผู้รับของประจำที่ทำการ','ส่งของ รับของ และตีกลับที่ทำการของตน'),
    ('STAFF','พนักงานทั่วไป','สร้างรายการส่งและติดตาม แต่รับของไม่ได้'),
    ('DRIVER','คนขับรถส่งของ','ดูรายการระหว่างทาง และบันทึกจุดผ่าน')`,

  `INSERT IGNORE INTO role_permissions (role_code, menu_key, can_view, can_edit) VALUES
    ('ADMIN','dashboard',1,0),('ADMIN','create',1,1),('ADMIN','inbound',1,1),('ADMIN','outbound',1,1),
    ('ADMIN','track',1,1),('ADMIN','reports',1,0),('ADMIN','users',1,1),('ADMIN','settings',1,1),
    ('MANAGER','dashboard',1,0),('MANAGER','create',1,1),('MANAGER','inbound',1,1),('MANAGER','outbound',1,1),
    ('MANAGER','track',1,0),('MANAGER','reports',1,0),('MANAGER','users',0,0),('MANAGER','settings',0,0),
    ('RECEIVER','dashboard',1,0),('RECEIVER','create',1,1),('RECEIVER','inbound',1,1),('RECEIVER','outbound',1,1),
    ('RECEIVER','track',1,0),('RECEIVER','reports',0,0),('RECEIVER','users',0,0),('RECEIVER','settings',0,0),
    ('STAFF','dashboard',1,0),('STAFF','create',1,1),('STAFF','inbound',1,0),('STAFF','outbound',1,1),
    ('STAFF','track',1,0),('STAFF','reports',0,0),('STAFF','users',0,0),('STAFF','settings',0,0),
    ('DRIVER','dashboard',1,0),('DRIVER','create',0,0),('DRIVER','inbound',0,0),('DRIVER','outbound',0,0),
    ('DRIVER','track',1,1),('DRIVER','reports',0,0),('DRIVER','users',0,0),('DRIVER','settings',0,0)`,
];

const down = [
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  `DROP PROCEDURE IF EXISTS sp_next_tracking_no`,
  `DROP DATABASE IF EXISTS ${A}`,
  `DROP VIEW IF EXISTS v_user_send_properties`,
  `DROP VIEW IF EXISTS v_user_access_properties`,
  `DROP VIEW IF EXISTS v_user_effective_permissions`,
  ...[
    "audit_logs", "archive_runs", "shipment_attachments", "shipment_events", "shipment_items", "shipments",
    "tracking_sequences", "user_sessions", "user_access_properties", "user_send_properties", "user_permissions",
    "users", "role_permissions", "roles", "menus", "app_settings", "return_reasons", "units", "departments", "properties",
  ].map((t) => `DROP TABLE IF EXISTS ${t}`),
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
