const userModels = require("../../models/users/userModels");
const authorizationModels = require("../../models/auth/authorizationModels");
const { toList } = require("../../service/roleRules");

// GET /api/me — the signed-in user, the effective menu permissions and the
// properties they may access (view / receive) and send to.
async function getMe(req, res, next) {
  try {
    const userId = req.auth.user.user_id;
    const user = userModels.toDto(await userModels.getUserByIdDB(userId));
    const menus = await authorizationModels.getMenusDB();
    return res.status(200).json({
      result: {
        user,
        permissions: toList(req.auth.permissions, menus),
        accessProperties: await authorizationModels.getScopePropertiesDB("access", userId),
        sendProperties: await authorizationModels.getScopePropertiesDB("send", userId),
      },
    });
  } catch (err) {
    return next(err);
  }
}

// GET /api/menus — the permission catalogue (any signed-in user).
async function getMenus(req, res, next) {
  try {
    const menus = await authorizationModels.getMenusDB();
    return res.status(200).json({
      result: menus.map((m) => ({
        menuKey: m.menu_key,
        nameEn: m.name_en,
        nameTh: m.name_th,
        hasView: Number(m.has_view) === 1,
        hasEdit: Number(m.has_edit) === 1,
        hasCancel: Number(m.has_cancel) === 1,
        viewDesc: m.view_desc,
        editDesc: m.edit_desc,
        cancelDesc: m.cancel_desc,
        sortOrder: m.sort_order,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getMe, getMenus };
