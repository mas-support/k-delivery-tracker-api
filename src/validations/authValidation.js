const Joi = require("joi");
const { passwordSchema } = require("../service/passwords");

const loginSchema = Joi.object({
  username: Joi.string().trim().lowercase().max(50).required(),
  password: Joi.string().max(200).required(),
});

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().max(200).required(),
  newPassword: passwordSchema.required(),
  confirmPassword: Joi.string().required().valid(Joi.ref("newPassword")).messages({ "any.only": "Passwords do not match" }),
});

module.exports = { loginSchema, changePasswordSchema };
