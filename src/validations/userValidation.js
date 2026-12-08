const Joi = require("joi");
const { passwordSchema } = require("../service/passwords");

// Users & roles (menu "users").

const USERNAME = /^[a-z0-9._-]{3,30}$/;
const ROLE_CODE = /^[A-Z][A-Z0-9_]{1,19}$/;

const propertyCode = Joi.string().trim().uppercase().max(20);
const email = Joi.string().trim().lowercase().email({ tlds: false }).max(255).allow("", null);

const userCreateSchema = Joi.object({
  username: Joi.string().trim().lowercase().pattern(USERNAME).required().messages({
    "string.pattern.base": "Username must be 3-30 characters: a-z, 0-9, dot, dash or underscore",
  }),
  password: passwordSchema.required(),
  firstName: Joi.string().trim().min(1).max(100).required(),
  lastName: Joi.string().trim().max(100).allow("", null),
  email,
  departmentId: Joi.number().integer().positive().allow(null),
  deskPropertyCode: propertyCode.required(),
  roleCode: Joi.string().trim().uppercase().max(20).required(),
  isActive: Joi.boolean().default(true),
});

// The fields a user may also change on their own profile page.
const ownProfileFields = {
  firstName: Joi.string().trim().min(1).max(100),
  lastName: Joi.string().trim().max(100).allow("", null),
  email,
};

// Plus what only the admin user edit changes.
const profileFields = {
  ...ownProfileFields,
  departmentId: Joi.number().integer().positive().allow(null),
  deskPropertyCode: propertyCode,
};

const profileUpdateSchema = Joi.object(ownProfileFields)
  .min(1)
  .messages({ "object.min": "Send at least one field to update" });

const userUpdateInfoSchema = Joi.object({
  ...profileFields,
  roleCode: Joi.string().trim().uppercase().max(20),
  isActive: Joi.boolean(),
})
  .min(1)
  .messages({ "object.min": "Send at least one field to update" });

const permissionItem = Joi.object({
  menuKey: Joi.string().max(30).required(),
  canView: Joi.boolean().default(false),
  canEdit: Joi.boolean().default(false),
  canCancel: Joi.boolean().default(false),
});

const userPermissionsSchema = Joi.object({
  useCustomPermissions: Joi.boolean().required(),
  permissions: Joi.array().items(permissionItem).max(100).when("useCustomPermissions", { is: true, then: Joi.required() }),
  sendScope: Joi.string().valid("ALL", "SELECTED").required(),
  sendProperties: Joi.array().items(propertyCode).max(500).unique().default([]),
  accessScope: Joi.string().valid("ALL", "SELECTED").required(),
  accessProperties: Joi.array().items(propertyCode).max(500).unique().default([]),
});

const resetPasswordSchema = Joi.object({
  newPassword: passwordSchema.required(),
  confirmPassword: Joi.string().required().valid(Joi.ref("newPassword")).messages({ "any.only": "Passwords do not match" }),
});

const USER_SORTABLE = {
  authId: "u.auth_id",
  username: "u.username",
  firstName: "u.first_name",
  lastName: "u.last_name",
  department: "d.department_name",
  desk: "u.desk_property_code",
  role: "r.role_name",
  isActive: "u.is_active",
  lastLoginAt: "u.last_login_at",
  createdAt: "u.created_at",
};

const userListExtra = { roleCode: Joi.string().trim().uppercase().max(20), deskPropertyCode: propertyCode };

const roleCreateSchema = Joi.object({
  roleCode: Joi.string().trim().uppercase().pattern(ROLE_CODE).required().messages({
    "string.pattern.base": "Role code must start with a letter: A-Z, 0-9 or underscore, 2-20 characters",
  }),
  roleName: Joi.string().trim().min(1).max(100).required(),
  description: Joi.string().trim().max(255).allow("", null),
  isActive: Joi.boolean().default(true),
  permissions: Joi.array().items(permissionItem).max(100).default([]),
});

const roleUpdateSchema = Joi.object({
  roleName: Joi.string().trim().min(1).max(100),
  description: Joi.string().trim().max(255).allow("", null),
  isActive: Joi.boolean(),
  permissions: Joi.array().items(permissionItem).max(100),
})
  .min(1)
  .messages({ "object.min": "Send at least one field to update" });

const ROLE_SORTABLE = { roleCode: "r.role_code", roleName: "r.role_name", userCount: "user_count", isActive: "r.is_active" };

module.exports = {
  ROLE_CODE,
  userCreateSchema,
  userUpdateInfoSchema,
  profileUpdateSchema,
  userPermissionsSchema,
  resetPasswordSchema,
  USER_SORTABLE,
  userListExtra,
  roleCreateSchema,
  roleUpdateSchema,
  ROLE_SORTABLE,
};
