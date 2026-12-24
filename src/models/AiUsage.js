const mongoose = require("mongoose");
const { isBillingEnabled } = require("../config/plans");


// =========================================================
// AI USAGE (per shop, per UTC day)
// =========================================================
//
// Counts AI calls and tokens so one shop can't run up the AI
// bill, and so the real cost per search can be worked out.
// No search text or shopper data is stored.
//
// Kept for 90 days, and deleted with the rest of the shop's data
// on shop/redact.
// =========================================================

const aiUsageSchema =
  new mongoose.Schema({
    shop: { type: String, required: true },
    // "YYYY-MM-DD" (UTC)
    day: { type: String, required: true },
    // Times an AI call was asked for (includes blocked ones)
    requests: { type: Number, default: 0 },
    // Of those, refused because of a limit
    blocked: { type: Number, default: 0 },
    // AI calls that finished, and their tokens
    completed: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
  }, {
    // Billing off: Mongoose must not create this collection or its
    // indexes at startup, so the database is untouched until plans go live.
    autoIndex: isBillingEnabled(),
    autoCreate: isBillingEnabled()
  });

aiUsageSchema.index({ shop: 1, day: 1 }, { unique: true });
aiUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });


module.exports =
  mongoose.models.AiUsage ||
  mongoose.model("AiUsage", aiUsageSchema);
