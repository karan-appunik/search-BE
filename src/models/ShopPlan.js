const mongoose = require("mongoose");
const { isBillingEnabled } = require("../config/plans");

// A shop's plan (copied from Shopify) and its AI search switch.
const shopPlanSchema =
  new mongoose.Schema({
    shop: { type: String, required: true, unique: true },
    // gid://shopify/Shop/123, needed to ask Shopify for the plan
    shopGid: { type: String, default: "" },
    planId: { type: String, default: "free" },
    trialEndsAt: { type: Date, default: null },
    // When the plan was last confirmed with Shopify
    checkedAt: { type: Date, default: null },
    // The merchant's own switch on the Plans page
    aiEnabled: { type: Boolean, default: true },
    // Agreed Enterprise limit; null = the plan's own limit
    customAiLimit: { type: Number, default: null }
  }, {
    // Billing off: Mongoose must not create this collection or its
    // indexes at startup, so the database is untouched until plans go live.
    autoIndex: isBillingEnabled(),
    autoCreate: isBillingEnabled()
  });

module.exports =
  mongoose.models.ShopPlan ||
  mongoose.model("ShopPlan", shopPlanSchema);
