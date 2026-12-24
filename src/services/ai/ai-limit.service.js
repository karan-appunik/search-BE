const mongoose = require("mongoose");

const AiUsage = require("../../models/AiUsage");
const { isBillingEnabled } = require("../../config/plans");


// =========================================================
// AI REQUEST LIMIT (per shop)
// =========================================================
//
// Checked only when the AI is really about to be called: cached
// answers, exact SKU matches and instant results never count.
//
// Over a limit, search keeps working: the word-matching engine
// (JEV) answers instead, the same path as any other AI failure.
//
// Two limits, both set with environment variables:
//   AI_MINUTE_LIMIT_PER_SHOP  short bursts (bots, loops)
//   AI_DAILY_LIMIT_PER_SHOP   total AI calls per UTC day
// 0 turns that limit off.
//
// These are safety brakes against bots and loops, not the plan
// limits (see config/plans.js). Cancelled searches count here,
// because the AI may still charge for them.
//
// Only active when BILLING_ENABLED=true. With billing off, nothing
// is limited, counted or written: the AI is called exactly as it
// was before plans existed.
//
// The daily brake never undercuts the shop's plan: it is the larger
// of AI_DAILY_LIMIT_PER_SHOP and a tenth of the plan's monthly AI
// searches (rounded up), so a store can use 10% of its month in one
// day. Free 500 -> 5,000 (env default), Starter 10,000 -> 5,000,
// Growth 50,000 -> 5,000, Enterprise 200,000 (custom) -> 20,000.
// A plan with unlimited AI adds nothing, so the env value applies.
// AI_DAILY_LIMIT_PER_SHOP=0 still turns the daily brake off.
//
// The daily count lives in MongoDB, so it survives restarts. If
// MongoDB is slow or unavailable, the in-memory count is used.
// =========================================================

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 90 * DAY_MS;
const COUNT_TIMEOUT_MS = 250;

function readLimit(name, fallback) {
  const raw = String(process.env[name] ?? "").trim();
  const value = Number(raw);

  return raw !== "" && Number.isInteger(value) && value >= 0
    ? value
    : fallback;
}

const MINUTE_LIMIT = readLimit("AI_MINUTE_LIMIT_PER_SHOP", 60);
const DAILY_LIMIT = readLimit("AI_DAILY_LIMIT_PER_SHOP", 5000);

// Share of the plan's monthly AI searches allowed in one day.
const PLAN_DAY_SHARE = 10;

/*
 * Daily brake for a shop whose plan allows `monthlyAiLimit` AI
 * searches a month (null/undefined = unlimited or unknown).
 * 0 = no daily brake.
 */
function dailyLimitFor(monthlyAiLimit) {
  if (!DAILY_LIMIT) {
    return 0;
  }

  const monthly = Number(monthlyAiLimit);
  const fromPlan =
    monthlyAiLimit !== null && monthlyAiLimit !== undefined && Number.isFinite(monthly) && monthly > 0
      ? Math.ceil(monthly / PLAN_DAY_SHARE)
      : 0;

  return Math.max(DAILY_LIMIT, fromPlan);
}

// shop -> { minute, minuteCount, day, dayCount }
const counters = new Map();


function cleanShop(shop) {
  return String(shop || "").trim().toLowerCase();
}

function isConnected() {
  return mongoose.connection?.readyState === 1;
}

function dayOf(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function addUsage(shop, now, amounts) {
  return AiUsage.findOneAndUpdate(
    { shop, day: dayOf(now) },
    {
      $inc: amounts,
      $setOnInsert: { expiresAt: new Date(now + KEEP_MS) }
    },
    { upsert: true, returnDocument: "after", lean: true }
  );
}

function addUsageInBackground(shop, now, amounts) {
  if (!shop || !isConnected()) {
    return;
  }

  addUsage(shop, now, amounts).catch(error => {
    console.warn("[AI LIMIT] Could not save usage:", error?.message || error);
  });
}

function countInMemory(shop, now) {
  const minute = Math.floor(now / 60000);
  const day = dayOf(now);

  // Forget shops not seen today, so the map can't grow forever.
  if (counters.size > 1000) {
    for (const [key, value] of counters) {
      if (value.day !== day) {
        counters.delete(key);
      }
    }
  }

  const entry =
    counters.get(shop) ||
    { minute, minuteCount: 0, day, dayCount: 0 };

  if (entry.minute !== minute) {
    entry.minute = minute;
    entry.minuteCount = 0;
  }

  if (entry.day !== day) {
    entry.day = day;
    entry.dayCount = 0;
  }

  entry.minuteCount += 1;
  counters.set(shop, entry);

  return entry;
}

// Today's requests including this one, or null when unavailable.
async function countInDatabase(shop, now) {
  if (!isConnected()) {
    return null;
  }

  let timer;

  try {
    const update = addUsage(shop, now, { requests: 1 })
      .then(usage => (usage?.requests || 0) - (usage?.blocked || 0))
      .catch(error => {
        console.warn("[AI LIMIT] Could not count request:", error?.message || error);
        return null;
      });

    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve(null), COUNT_TIMEOUT_MS);
    });

    return await Promise.race([update, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function refuse(shop, now, kind) {
  console.warn(`[AI LIMIT] ${kind} limit reached for ${shop}; word matching answers`);

  addUsageInBackground(shop, now, { blocked: 1 });

  const error = new Error(`AI ${kind} limit reached`);
  error.code = "AI_LIMIT";
  throw error;
}


/*
 * Call right before an AI request. Resolves when the shop may use
 * the AI; throws (code "AI_LIMIT") when it is over a limit.
 * `monthlyAiLimit` = the shop's plan limit (see dailyLimitFor).
 * Billing off: resolves at once, no counting, no database.
 */
async function reserveAiCall(shop, now = Date.now(), { monthlyAiLimit } = {}) {
  if (!isBillingEnabled()) {
    return;
  }

  const shopKey = cleanShop(shop);

  if (!shopKey) {
    return;
  }

  const dailyLimit = dailyLimitFor(monthlyAiLimit);

  const entry = countInMemory(shopKey, now);

  if (MINUTE_LIMIT && entry.minuteCount > MINUTE_LIMIT) {
    addUsageInBackground(shopKey, now, { requests: 1 });
    refuse(shopKey, now, "minute");
  }

  const stored = await countInDatabase(shopKey, now);
  const usedToday = Math.max(stored ?? 0, entry.dayCount + 1);

  if (dailyLimit && usedToday > dailyLimit) {
    refuse(shopKey, now, "daily");
  }

  entry.dayCount += 1;
}

// Tokens reported by Ollama for a finished answer. Billing off: no-op.
function recordAiUsage(shop, data, now = Date.now()) {
  if (!isBillingEnabled()) {
    return;
  }

  addUsageInBackground(cleanShop(shop), now, {
    completed: 1,
    inputTokens: Number(data?.prompt_eval_count) || 0,
    outputTokens: Number(data?.eval_count) || 0
  });
}

// GDPR shop/redact. Errors are thrown so Shopify retries. Runs
// whatever BILLING_ENABLED says: usage saved while billing was on
// must still be deleted.
async function deleteShopUsage(shop) {
  const shopKey = cleanShop(shop);

  counters.delete(shopKey);

  if (!shopKey) {
    return 0;
  }

  // Never report a delete that didn't happen: the redact request
  // fails (non-2xx) and Shopify sends it again later.
  if (!isConnected()) {
    throw new Error("MongoDB is not connected; AI usage not deleted");
  }

  const result = await AiUsage.deleteMany({ shop: shopKey });
  return result.deletedCount || 0;
}


module.exports = {
  dailyLimitFor,
  reserveAiCall,
  recordAiUsage,
  deleteShopUsage
};
