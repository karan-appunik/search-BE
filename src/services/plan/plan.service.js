const ShopPlan = require("../../models/ShopPlan");
const SearchUsage = require("../../models/SearchUsage");
const {
  PLANS,
  getPlanById,
  getPlanByHandle,
  isBillingEnabled
} = require("../../config/plans");
const { fetchActiveSubscription } = require("./partner-api.service");


// =========================================================
// A SHOP'S PLAN AND ITS MONTHLY USAGE
// =========================================================
//
// Rules:
//   - AI limit reached, or AI switched off -> keyword search
//   - keyword limit reached -> Shopify's own search
//   - if the plan or usage can't be read, search carries on
//
// The plan is re-checked with Shopify at most once an hour while the
// store is being searched or its admin is open (ensurePlan), and
// every time the Plans page opens.
// =========================================================

const RECHECK_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

// A search never waits longer than this for the plan and usage.
const ACCESS_TIMEOUT_MS = 250;

const SHOP_GID = /^gid:\/\/shopify\/Shop\/\d+$/;

const lastAttempt = new Map();

function cleanShop(shop) {
  return String(shop || "").trim().toLowerCase();
}

function monthOf(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

function nextReset(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}


async function refreshPlan(shop, shopGid) {
  const shopKey = cleanShop(shop);

  lastAttempt.set(shopKey, Date.now());

  const subscription = await fetchActiveSubscription(shopGid);

  const handles = (subscription?.items || [])
    .map(item => item?.handle)
    .filter(Boolean);

  let plan = getPlanById("free");

  if (subscription) {
    plan = handles.map(getPlanByHandle).find(Boolean);

    if (!plan) {
      // Never change a paying store's plan because of a handle we
      // don't know: keep what it had and make the problem visible.
      throw new Error(
        `Unknown plan handle "${handles.join(", ")}" for ${shopKey}: add it in src/config/plans.js`
      );
    }
  }

  return ShopPlan.findOneAndUpdate(
    { shop: shopKey },
    {
      $set: {
        shopGid,
        planId: plan.id,
        trialEndsAt: subscription?.trialEndsAt || null,
        checkedAt: new Date()
      }
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, lean: true }
  );
}

function refreshInBackground(record) {
  if (!record?.shopGid) {
    return false;
  }

  const age = Date.now() - new Date(record.checkedAt || 0).getTime();
  const sinceAttempt = Date.now() - (lastAttempt.get(record.shop) || 0);

  if (age < RECHECK_MS || sinceAttempt < RETRY_MS) {
    return false;
  }

  refreshPlan(record.shop, record.shopGid).catch(error => {
    console.error("[PLAN] Could not check the plan, keeping the last one:", error.message);
  });

  return true;
}

// Resolves to `fallback` if `promise` takes longer than `ms`.
async function withTimeout(promise, ms, fallback) {
  let timer;

  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(fallback), ms);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}


/*
 * What a shop may use right now:
 *   { billing, canUseAi, useShopifySearch, aiLimit }
 * aiLimit = the plan's monthly AI searches (undefined when unknown).
 * If MongoDB is slow (over ACCESS_TIMEOUT_MS) or fails, the search
 * carries on with no plan limit.
 */
const NO_LIMIT = Object.freeze({ billing: true, canUseAi: true, useShopifySearch: false });
const TIMED_OUT = Symbol("timed out");

async function readSearchAccess(shop) {
  const shopKey = cleanShop(shop);

  const [record, usage] = await Promise.all([
    ShopPlan.findOne({ shop: shopKey }).lean(),
    SearchUsage.findOne({ shop: shopKey, month: monthOf() }).lean()
  ]);

  refreshInBackground(record);

  // Plan never confirmed with Shopify yet (new shop, admin not opened
  // since plans went live, or the Partner API failing): no plan limit,
  // so a paying store is never held to Free limits by mistake. The
  // merchant's AI switch and the daily bot cap still apply.
  if (!record?.checkedAt) {
    return { ...NO_LIMIT, canUseAi: record?.aiEnabled !== false };
  }

  const { aiLimit, keywordLimit } = limitsOf(record);

  return {
    billing: true,
    canUseAi: record?.aiEnabled !== false && !isReached(usage?.ai, aiLimit),
    useShopifySearch: isReached(usage?.keyword, keywordLimit),
    aiLimit
  };
}

async function getSearchAccess(shop) {
  if (!isBillingEnabled()) {
    return { billing: false, canUseAi: true, useShopifySearch: false };
  }

  try {
    const access = await withTimeout(readSearchAccess(shop), ACCESS_TIMEOUT_MS, TIMED_OUT);

    if (access === TIMED_OUT) {
      console.warn("[PLAN] Plan or usage too slow to read, search carries on");
      return { ...NO_LIMIT };
    }

    return access;
  } catch (error) {
    console.error("[PLAN] Could not read plan or usage, search carries on:", error.message);
    return { ...NO_LIMIT };
  }
}

function limitsOf(record) {
  const plan = getPlanById(record?.planId);

  return {
    aiLimit: plan.id === "enterprise" ? record?.customAiLimit ?? plan.aiLimit : plan.aiLimit,
    keywordLimit: plan.keywordLimit
  };
}

function isReached(used, limit) {
  return limit !== null && (used || 0) >= limit;
}

// kind: "ai" | "keyword". Never delays or breaks a search.
function countSearch(shop, kind) {
  if (!isBillingEnabled()) {
    return;
  }

  SearchUsage.updateOne(
    { shop: cleanShop(shop), month: monthOf() },
    { $inc: { [kind]: 1 } },
    { upsert: true }
  ).catch(error => {
    console.error("[PLAN] Could not count a search:", error.message);
  });
}


// Everything the Plans page shows.
async function getPlanSummary({ shop, shopGid }) {
  const shopKey = cleanShop(shop);
  let checkFailed = false;

  if (isBillingEnabled() && shopGid) {
    try {
      await refreshPlan(shopKey, shopGid);
    } catch (error) {
      checkFailed = true;
      console.error("[PLAN] Could not check the plan:", error.message);

      // Remember the id, so later checks can run by themselves.
      await ShopPlan.updateOne({ shop: shopKey }, { $set: { shopGid } }, { upsert: true });
    }
  }

  const [record, usage] = await Promise.all([
    ShopPlan.findOne({ shop: shopKey }).lean(),
    SearchUsage.findOne({ shop: shopKey, month: monthOf() }).lean()
  ]);

  const plan = getPlanById(record?.planId);

  return {
    billingEnabled: isBillingEnabled(),
    checkFailed,
    planId: plan.id,
    planName: plan.name,
    trialEndsAt: record?.trialEndsAt || null,
    aiEnabled: record?.aiEnabled !== false,
    usage: { ai: usage?.ai || 0, keyword: usage?.keyword || 0 },
    limits: limitsOf(record),
    resetsAt: nextReset().toISOString(),
    plans: PLANS.map(({ handles, ...shown }) => shown)
  };
}

/*
 * Called by the Shopify app when its admin opens (app.jsx loader,
 * throttled there), so a store's plan is known without the Plans
 * page ever being opened. Saves the shop's GID if it is new and
 * re-checks the plan with Shopify in the background when the last
 * check is over an hour old. Billing off: does nothing.
 */
async function ensurePlan({ shop, shopGid }) {
  if (!isBillingEnabled()) {
    return { billing: false, refreshing: false };
  }

  const shopKey = cleanShop(shop);

  if (!shopKey || !SHOP_GID.test(String(shopGid || ""))) {
    throw Object.assign(new Error("A shop and its gid://shopify/Shop/ id are required"), { status: 400 });
  }

  let record = await ShopPlan.findOne({ shop: shopKey }).lean();

  if (record?.shopGid !== shopGid) {
    await ShopPlan.updateOne({ shop: shopKey }, { $set: { shopGid } }, { upsert: true });
    record = { ...record, shop: shopKey, shopGid };
  }

  return { billing: true, refreshing: refreshInBackground(record) };
}

async function setAiEnabled(shop, enabled) {
  await ShopPlan.updateOne(
    { shop: cleanShop(shop) },
    { $set: { aiEnabled: enabled === true } },
    { upsert: true }
  );
}

// GDPR shop/redact
async function deleteShopPlan(shop) {
  const filter = { shop: cleanShop(shop) };
  await Promise.all([ShopPlan.deleteMany(filter), SearchUsage.deleteMany(filter)]);
}

module.exports = {
  getSearchAccess,
  countSearch,
  getPlanSummary,
  ensurePlan,
  setAiEnabled,
  deleteShopPlan
};
