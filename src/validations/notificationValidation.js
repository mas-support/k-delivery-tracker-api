const Joi = require("joi");

// The bell: GET /api/notifications
const notificationListSchema = Joi.object({
  limit: Joi.number().integer().min(1).max(100).default(20),
  unreadOnly: Joi.boolean().truthy("1").falsy("0").default(false),
});

module.exports = { notificationListSchema };
