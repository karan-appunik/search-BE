const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// Plans, limits and AI/keyword routing. No network, no database: the
// models are replaced with small in-memory versions.
process.env.OLLAMA_API_KEY = "test-key";
process.env.PARTNER_ORG_ID = "1";
process.env.PARTNER_API_TOKEN = "token";
process.env.SHOPIFY_APP_GID = "gid://shopify/App/1";
process.env.INTERNAL_API_SECRET = "test-internal-secret";

// Kept for the HTTP route test; every other fetch is faked below.
const realFetch = global.fetch;

const Product = require("../src/models/Product");
const Goal = require("../src/models/Goal");
const ShopPlan = require("../src/models/ShopPlan");
const SearchUsage = require("../src/models/SearchUsage");

const SHOP = "plans.myshopify.com";

const products = ["Blue Running Shoes", "Linen Sofa", "Leather Wallet"].map((title, i) => ({
  _id: `i${i}`, shop: SHOP, sku: `S${i}`, matchKey: `S${i}`, shopifyProductId: `p${i}`,
  title, productType: "", vendor: "", tags: [], handle: `h${i}`, availableForSale: true,
  price: 50, description: "word ".repeat(200), updatedAt: new Date()
}));

const chain = data => {
  const query = {};
  for (const name of ["select", "sort", "limit", "skip"]) query[name] = () => query;
  query.lean = async () => data;
  query.then = (ok, fail) => Promise.resolve(data).then(ok, fail);
  return query;
};

Product.find = filter => {
  if (filter?.$text) return chain([]);
  const keys = filter?.matchKey?.$in || filter?.sku?.$in;
  if (keys) return chain(products.filter(p => keys.includes(p.sku)));
  return chain(filter?.$or || filter?.$and ? [] : products);
};
Product.findOne = () => chain(null);
Goal.findOne = () => chain(null);

let plan;
let usage;

ShopPlan.findOne = () => ({ lean: async () => plan });
ShopPlan.findOneAndUpdate = async (filter, update) => (plan = { ...plan, ...filter, ...update.$set });
ShopPlan.updateOne = async (filter, update) => { plan = { ...plan, ...filter, ...update.$set }; };
SearchUsage.findOne = () => ({ lean: async () => ({ ...usage }) });
SearchUsage.updateOne = async (filter, update) => {
  for (const [key, value] of Object.entries(update.$inc)) usage[key] += value;
};

let aiCalls = 0;
let aiPrompt = null;
let subscription = null;

global.fetch = async (url, options) => {
  if (String(url).includes("partners.shopify.com")) {
    if (subscription === "down") return { ok: false, status: 500 };
    return { ok: true, status: 200, json: async () => ({ data: { activeSubscription: subscription } }) };
  }

  aiCalls += 1;
  aiPrompt = JSON.parse(JSON.parse(options.body).messages[1].content);
  return {
    ok: true, status: 200,
    json: async () => ({
      done_reason: "stop",
      message: {
        content: JSON.stringify({
          intent: "product_search",
          resultType: "direct",
          recommendations: [{ sku: aiPrompt.products[0].sku, score: 90 }]
        })
      }
    })
  };
};

const { searchProducts } = require("../src/services/search/search.service");
const { getPlanSummary, getSearchAccess } = require("../src/services/plan/plan.service");
const { isContextualQuery } = require("../src/services/search/query-type.service");

const search = (query, extra = {}) => searchProducts({ shop: SHOP, query, mode: "final", ...extra });

beforeEach(() => {
  process.env.BILLING_ENABLED = "true";
  plan = { shop: SHOP, planId: "starter", checkedAt: new Date() };
  usage = { ai: 0, keyword: 0 };
  aiCalls = 0;
});

test("contextual and plain searches are told apart", () => {
  for (const query of ["gift for dad", "shoes under $80", "shoes under 80", "red dress not long",
    "something to keep my coffee hot", "cheap sofa", "what goes with jeans?", "dress with pockets"]) {
    assert.equal(isContextualQuery(query), true, query);
  }
  for (const query of ["shoes", "blue running shoes", "under eye cream", "under armour shirt",
    "over ear headphones", "men's leather wallet", "no show socks", "size 10 boots"]) {
    assert.equal(isContextualQuery(query), false, query);
  }
});

test("plain words use keywords; contextual searches use and count as AI", async () => {
  const plain = await search("running shoes");
  assert.equal(plain.products[0].title, "Blue Running Shoes");
  assert.equal(aiCalls, 0);
  assert.deepEqual(usage, { ai: 0, keyword: 1 });

  await search("sofa for a small flat");
  assert.equal(aiCalls, 1);
  assert.deepEqual(usage, { ai: 1, keyword: 1 });
  assert.ok(aiPrompt.products.every(p => p.description.length <= 250));

  // same search again: cached answer, still an AI search for the merchant
  await search("sofa for a small flat");
  assert.equal(aiCalls, 1);
  assert.equal(usage.ai, 2);
});

test("AI helps when keywords find nothing, and answers suggested questions", async () => {
  await search("couch");
  assert.equal(usage.ai, 1);
  await search("running shoes", { ask: true });
  assert.equal(usage.ai, 2);
});

test("instant previews are not counted", async () => {
  await search("running shoes", { mode: "preview" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(usage, { ai: 0, keyword: 0 });
});

test("AI limit reached or switched off: keyword search answers", async () => {
  usage.ai = 9999;
  await search("wallet for my dad");
  assert.equal(usage.ai, 10000);

  aiCalls = 0;
  const limited = await search("shoes for my dad");
  assert.equal(aiCalls, 0);
  assert.notEqual(limited.native, true);
  assert.equal(usage.keyword, 1);

  usage.ai = 0;
  plan.aiEnabled = false;
  await search("shoes for my brother");
  assert.equal(aiCalls, 0);
});

test("keyword limit reached: Shopify's search takes over, except when unlimited", async () => {
  usage.keyword = 100000;
  assert.equal((await search("running shoes")).native, true);
  plan.planId = "growth";
  assert.notEqual((await search("running shoes")).native, true);
});

test("plan comes from Shopify; an outage or unknown handle keeps the last plan", async () => {
  const shopGid = "gid://shopify/Shop/1";

  subscription = { trialEndsAt: "2027-01-05T00:00:00Z", items: [{ handle: "growth" }] };
  let summary = await getPlanSummary({ shop: SHOP, shopGid });
  assert.equal(summary.planId, "growth");
  assert.equal(summary.limits.aiLimit, 50000);

  for (const broken of ["down", { items: [{ handle: "mystery" }] }]) {
    subscription = broken;
    summary = await getPlanSummary({ shop: SHOP, shopGid });
    assert.equal(summary.planId, "growth");
    assert.equal(summary.checkFailed, true);
  }

  subscription = { items: [{ handle: "enterprise-acme" }] };
  plan.customAiLimit = 200000;
  assert.equal((await getPlanSummary({ shop: SHOP, shopGid })).limits.aiLimit, 200000);

  subscription = null;
  assert.equal((await getPlanSummary({ shop: SHOP, shopGid })).planId, "free");
});

test("billing off: nothing is limited or counted, AI answers as before", async () => {
  process.env.BILLING_ENABLED = "false";
  usage = { ai: 999999, keyword: 999999 };
  const result = await search("blue running shoes");
  assert.equal(aiCalls, 1);
  assert.notEqual(result.native, true);
  assert.deepEqual(usage, { ai: 999999, keyword: 999999 });
});

test("billing off: the AI gets full descriptions, exactly as before plans", async () => {
  process.env.BILLING_ENABLED = "false";
  await search("full description check for my sister");
  assert.equal(aiCalls, 1);
  assert.ok(aiPrompt.products.length > 0);
  for (const sent of aiPrompt.products) {
    // ai.service trims outer whitespace when building the prompt
    // (unchanged by plans); nothing is cut from the text itself.
    assert.equal(sent.description, products.find(p => p.sku === sent.sku).description.trim());
    assert.ok(sent.description.length > 250);
  }
});

test("billing on: descriptions sent to the AI are trimmed to 250 characters", async () => {
  await search("trimmed description check for my sister");
  assert.equal(aiCalls, 1);
  for (const sent of aiPrompt.products) {
    assert.ok(sent.description.length <= 250);
    assert.ok(sent.description.length < products[0].description.length);
  }
});

test("search access carries the plan's AI limit (scales the daily AI brake)", async () => {
  assert.equal((await getSearchAccess(SHOP)).aiLimit, 10000);
  plan = { shop: SHOP, planId: "enterprise", customAiLimit: 200000, checkedAt: new Date() };
  assert.equal((await getSearchAccess(SHOP)).aiLimit, 200000);
  process.env.BILLING_ENABLED = "false";
  assert.equal((await getSearchAccess(SHOP)).aiLimit, undefined);
});

test("plan not confirmed with Shopify yet: no plan limits, never Shopify's search", async () => {
  usage = { ai: 999999, keyword: 999999 };

  for (const unchecked of [null, { shop: SHOP, planId: "free", checkedAt: null }]) {
    plan = unchecked;
    const access = await getSearchAccess(SHOP);
    assert.equal(access.canUseAi, true);
    assert.equal(access.useShopifySearch, false);
    assert.equal(access.aiLimit, undefined);
  }

  // The merchant's own AI switch still counts.
  plan = { shop: SHOP, planId: "free", checkedAt: null, aiEnabled: false };
  assert.equal((await getSearchAccess(SHOP)).canUseAi, false);

  // Once confirmed, the plan's limits apply.
  plan = { shop: SHOP, planId: "free", checkedAt: new Date() };
  assert.equal((await getSearchAccess(SHOP)).useShopifySearch, true);
});

test("slow MongoDB: search access gives up after ~250 ms with no limit", async () => {
  const original = ShopPlan.findOne;
  ShopPlan.findOne = () => ({ lean: () => new Promise(resolve => setTimeout(() => resolve(plan), 3000).unref()) });
  usage = { ai: 999999, keyword: 999999 };

  try {
    const started = Date.now();
    const access = await getSearchAccess(SHOP);
    const took = Date.now() - started;

    assert.ok(took < 1000, `took ${took} ms`);
    assert.equal(access.canUseAi, true);
    assert.equal(access.useShopifySearch, false);
  } finally {
    ShopPlan.findOne = original;
  }
});

test("POST /api/internal/plan/ensure: secret required, saves the GID, re-checks the plan", async () => {
  const express = require("express");
  const planRoutes = require("../src/routes/plan.routes");
  const app = express();
  app.use("/api/internal/plan", express.json(), planRoutes);
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/internal/plan/ensure`;

  const ensure = (body, secret) =>
    realFetch(base, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "x-internal-api-secret": secret } : {})
      },
      body: JSON.stringify(body)
    });

  const OTHER = "ensure.myshopify.com";
  const shopGid = "gid://shopify/Shop/42";

  try {
    assert.equal((await ensure({ shop: OTHER, shopGid })).status, 401);
    assert.equal((await ensure({ shop: OTHER, shopGid }, "wrong-secret-value!!")).status, 401);
    assert.equal((await ensure({ shop: OTHER, shopGid: "not-a-gid" }, "test-internal-secret")).status, 400);

    // Billing off: nothing is read or written.
    process.env.BILLING_ENABLED = "false";
    plan = null;
    let response = await ensure({ shop: OTHER, shopGid }, "test-internal-secret");
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { billing: false, refreshing: false });
    assert.equal(plan, null);

    // Billing on: GID saved, plan fetched from Shopify in the background.
    process.env.BILLING_ENABLED = "true";
    subscription = { trialEndsAt: null, items: [{ handle: "starter" }] };
    response = await ensure({ shop: OTHER, shopGid }, "test-internal-secret");
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { billing: true, refreshing: true });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(plan.shopGid, shopGid);
    assert.equal(plan.planId, "starter");

    // Checked just now: a second call doesn't ask Shopify again.
    response = await ensure({ shop: OTHER, shopGid }, "test-internal-secret");
    assert.equal((await response.json()).data.refreshing, false);
  } finally {
    server.close();
  }
});
