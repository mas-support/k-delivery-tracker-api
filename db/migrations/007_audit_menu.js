// Migration 007 — audit log screen (final round, part 7): menu "audit",
// view only, granted to ADMIN only.
exports.up = async (knex) => {
  await knex.raw(`INSERT INTO menus (menu_key, name_en, name_th, has_view, has_edit, view_desc, edit_desc, sort_order)
    VALUES ('audit','Audit log','บันทึกการใช้งาน',1,0,'ดูบันทึกการเปลี่ยนแปลงและการเข้าสู่ระบบ',NULL,10)`);
  await knex.raw(`INSERT INTO role_permissions (role_code, menu_key, can_view, can_edit)
    SELECT role_code, 'audit', CASE WHEN role_code = 'ADMIN' THEN 1 ELSE 0 END, 0 FROM roles`);
};

exports.down = async (knex) => {
  await knex.raw("DELETE FROM role_permissions WHERE menu_key = 'audit'");
  await knex.raw("DELETE FROM user_permissions WHERE menu_key = 'audit'");
  await knex.raw("DELETE FROM menus WHERE menu_key = 'audit'");
};
