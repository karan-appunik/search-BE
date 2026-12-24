const mongoose = require("mongoose");
const { isBillingEnabled } = require("../config/plans");

// Searches used per shop and calendar month. No search text is stored.
const searchUsageSchema =
  new mongoose.Schema({
    shop: { type: String, required: true },
    // "YYYY-MM" (UTC)
    month: { type: String, required: true },
    ai: { type: Number, default: 0 },
    keyword: { type: Number, default: 0 }
  }, {
    // Billing off: Mongoose must not create this collection or its
    // indexes at startup, so the database is untouched until plans go live.
    autoIndex: isBillingEnabled(),
    autoCreate: isBillingEnabled()
  });

searchUsageSchema.index({ shop: 1, month: 1 }, { unique: true });

module.exports =
  mongoose.models.SearchUsage ||
  mongoose.model("SearchUsage", searchUsageSchema);
