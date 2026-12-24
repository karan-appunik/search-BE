const Product = require("../models/Product");
const { invalidateShop } = require("../services/search/jev-index.service");
const { deleteGoal } = require("../services/goal/goal.service");
const { forgetShopAnswers } = require("../services/ai/ai.service");
const { deleteShopUsage } = require("../services/ai/ai-limit.service");
const { deleteShopPlan } = require("../services/plan/plan.service");

// =========================================================
// GDPR: SHOP REDACT
// =========================================================
//
// Shopify sends shop/redact ~48 hours after a shop uninstalls the
// app, and requires the app to delete everything it holds for
// that shop. Today, nothing does this: webhooks.app.uninstalled.jsx
// only clears the login session — the shop's product catalog and
// goal/rule end up orphaned in MongoDB forever. This is
// the actual data-deletion step, using only functions the rest of
// the app already relies on (invalidateShop, deleteGoal) —
// no new deletion logic, just wiring the same cleanup already
// proven correct elsewhere (see the earlier orphan-data
// fix) into this mandatory compliance path.
//
// Idempotent and safe to run more than once (e.g. a redelivered
// webhook): deleting an already-empty shop's data is a no-op.
// =========================================================

const redactShop = async (req, res) => {
  try {
    const { shop } = req.body;

    if (!shop) {
      return res.status(400).json({
        success: false,
        message: "Shop is required"
      });
    }

    const deleteResult = await Product.deleteMany({ shop });

    // drop the shop's cached catalog from memory too
    invalidateShop(shop);

    const goalDeleted = await deleteGoal(shop);

    // AI answers for this shop (in memory and stored)
    const answersDeleted = await forgetShopAnswers(shop);

    // AI usage counts for this shop
    const usageDeleted = await deleteShopUsage(shop);
    await deleteShopPlan(shop);

    console.log("[SHOP REDACT] Complete", {
      shop,
      productsDeleted: deleteResult.deletedCount || 0,
      goalDeleted,
      answersDeleted,
      usageDeleted
    });

    return res.status(200).json({
      success: true,
      data: {
        productsDeleted: deleteResult.deletedCount || 0,
        goalDeleted
      }
    });
  } catch (error) {
    console.error("[SHOP REDACT] Failed:", error);

    return res.status(500).json({
      success: false,
      message: "Shop redact failed"
    });
  }
};

module.exports = { redactShop };
