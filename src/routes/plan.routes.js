const express = require("express");

const { internalAuth } = require("../middleware/internal-auth");
const { getPlanSummary, ensurePlan, setAiEnabled } = require("../services/plan/plan.service");

const router = express.Router();

// Only the Shopify app (admin pages) calls these.
router.use(internalAuth);

router.get("/", async (req, res) => {
  const shop = String(req.query.shop || "").trim();

  if (!shop) {
    return res.status(400).json({ success: false, message: "Shop is required" });
  }

  try {
    const data = await getPlanSummary({
      shop,
      shopGid: String(req.query.shopGid || "").trim()
    });

    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("[PLAN] Failed to load:", error);
    return res.status(500).json({ success: false, message: "Unable to load your plan" });
  }
});

// Admin opened: remember the shop's GID and re-check its plan in the
// background when due. Answers at once; never waits for Shopify.
router.post("/ensure", async (req, res) => {
  const shop = String(req.body?.shop || "").trim();
  const shopGid = String(req.body?.shopGid || "").trim();

  if (!shop || !shopGid) {
    return res.status(400).json({ success: false, message: "Shop and shopGid are required" });
  }

  try {
    const data = await ensurePlan({ shop, shopGid });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.status === 400) {
      return res.status(400).json({ success: false, message: error.message });
    }

    console.error("[PLAN] Failed to ensure the plan:", error);
    return res.status(500).json({ success: false, message: "Unable to check your plan" });
  }
});

router.post("/ai-enabled", async (req, res) => {
  const shop = String(req.body?.shop || "").trim();

  if (!shop || typeof req.body?.enabled !== "boolean") {
    return res.status(400).json({ success: false, message: "Shop and enabled are required" });
  }

  try {
    await setAiEnabled(shop, req.body.enabled);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("[PLAN] Failed to save the AI switch:", error);
    return res.status(500).json({ success: false, message: "Unable to save" });
  }
});

module.exports = router;
