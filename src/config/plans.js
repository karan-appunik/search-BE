// =========================================================
// PLANS: the one place for limits
// =========================================================
//
// Prices are charged by Shopify (Shopify App Pricing). The price
// text here is only shown on the app's Plans page, so keep it the
// same as in the Partner Dashboard.
//
// `handles` = the plan handles the Partner API returns.
// null = unlimited. Limits are per calendar month (UTC).
// =========================================================

const PLANS = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    handles: ["free"],
    aiLimit: 500,
    keywordLimit: 10000,
    trialDays: 0
  },
  {
    id: "starter",
    name: "Starter",
    price: "$19",
    handles: ["starter"],
    aiLimit: 10000,
    keywordLimit: 100000,
    trialDays: 7
  },
  {
    id: "growth",
    name: "Growth",
    price: "$49",
    handles: ["growth"],
    aiLimit: 50000,
    keywordLimit: null,
    trialDays: 7
  },
  {
    // Private plans made for one store. The AI limit agreed with that
    // store is saved with scripts/set-ai-limit.js.
    id: "enterprise",
    name: "Enterprise",
    price: "Custom",
    handles: ["enterprise"],
    aiLimit: 100000,
    keywordLimit: null,
    trialDays: 0
  }
];

const FREE = PLANS[0];

function getPlanById(id) {
  return PLANS.find(plan => plan.id === id) || FREE;
}

/*
 * Handle -> plan, or null when it isn't one of ours. A private plan's
 * handle only has to start with "enterprise" (e.g. "enterprise-acme").
 */
function getPlanByHandle(handle) {
  const key = String(handle || "").trim().toLowerCase();

  if (!key) {
    return null;
  }

  return (
    PLANS.find(plan => plan.handles.includes(key)) ||
    (key.startsWith("enterprise") ? getPlanById("enterprise") : null)
  );
}

// Off until the plans are live in Shopify: search then works exactly
// as before, with no plan limits.
function isBillingEnabled() {
  return String(process.env.BILLING_ENABLED || "").trim().toLowerCase() === "true";
}

module.exports = { PLANS, getPlanById, getPlanByHandle, isBillingEnabled };
