const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

// Per-shop AI limit (no network, no database: in-memory counts; the
// AiUsage model is replaced where a test needs to see its calls).
process.env.OLLAMA_API_KEY = "test-key";
process.env.AI_MINUTE_LIMIT_PER_SHOP = "3";
process.env.AI_DAILY_LIMIT_PER_SHOP = "5";

const AiUsage = require("../src/models/AiUsage");
const Product = require("../src/models/Product");
const Goal = require("../src/models/Goal");
const { recommendProducts } = require("../src/services/ai/ai.service");
const {
  reserveAiCall,
  recordAiUsage,
  dailyLimitFor,
  deleteShopUsage
} = require("../src/services/ai/ai-limit.service");
const { redactShop } = require("../src/controllers/privacy.controller");

// The limit only exists while plans are on.
beforeEach(() => {
  process.env.BILLING_ENABLED = "true";
});

// Pretend MongoDB is connected, so the limit would really use it.
async function withFakeConnection(run) {
  const connection = mongoose.connection;
  Object.defineProperty(connection, "readyState", { configurable: true, get: () => 1 });

  try {
    return await run();
  } finally {
    delete connection.readyState;
  }
}

let aiCalls = 0;

global.fetch = async () => {
  aiCalls += 1;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      done_reason: "stop",
      message: { content: '{"intent":"product_search","resultType":"direct","recommendations":[{"sku":"A","score":90}]}' }
    })
  };
};

const search = (shop, query) =>
  recommendProducts({
    shop,
    query,
    products: [{ sku: "A", title: "Mug", availableForSale: true }]
  });

test("over the limit the AI is not called; other shops and cached answers still work", async () => {
  for (const query of ["one", "two", "three"]) {
    await search("a.myshopify.com", query);
  }

  await assert.rejects(search("a.myshopify.com", "four"), { code: "AI_LIMIT" });
  assert.equal(aiCalls, 3);

  const cached = await search("a.myshopify.com", "one");
  assert.equal(cached.recommendations[0].sku, "A");
  assert.equal(aiCalls, 3);

  await search("b.myshopify.com", "four");
  assert.equal(aiCalls, 4);
});

test("daily limit blocks across minutes and resets the next day", async () => {
  const start = Date.UTC(2027, 0, 1, 10);

  for (let i = 0; i < 5; i += 1) {
    await reserveAiCall("c.myshopify.com", start + i * 60000);
  }

  await assert.rejects(reserveAiCall("c.myshopify.com", start + 6 * 60000), /daily/);
  await reserveAiCall("c.myshopify.com", start + 24 * 60 * 60000);
});

test("billing off: no limit, nothing counted, no database access", async () => {
  const original = AiUsage.findOneAndUpdate;
  let dbCalls = 0;
  AiUsage.findOneAndUpdate = async () => {
    dbCalls += 1;
    return { requests: 1, blocked: 0 };
  };

  try {
    await withFakeConnection(async () => {
      process.env.BILLING_ENABLED = "false";

      // Far over both limits (3 a minute, 5 a day): still allowed.
      for (let i = 0; i < 50; i += 1) {
        await reserveAiCall("off.myshopify.com");
      }
      recordAiUsage("off.myshopify.com", { prompt_eval_count: 10, eval_count: 5 });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(dbCalls, 0);

      // The same calls with billing on do reach the database.
      process.env.BILLING_ENABLED = "true";
      await reserveAiCall("on.myshopify.com");
      recordAiUsage("on.myshopify.com", { prompt_eval_count: 10, eval_count: 5 });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(dbCalls, 2);
    });
  } finally {
    AiUsage.findOneAndUpdate = original;
  }
});

test("billing off: recommendProducts calls the AI with no limit", async () => {
  process.env.BILLING_ENABLED = "false";
  const before = aiCalls;

  for (const query of ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"]) {
    await search("e.myshopify.com", query);
  }

  assert.equal(aiCalls - before, 7);
});

test("daily brake scales with the plan, never below the env value", async () => {
  // AI_DAILY_LIMIT_PER_SHOP=5 in this file.
  assert.equal(dailyLimitFor(undefined), 5);
  assert.equal(dailyLimitFor(null), 5);
  assert.equal(dailyLimitFor(20), 5);
  assert.equal(dailyLimitFor(500), 50);
  assert.equal(dailyLimitFor(10000), 1000);
  assert.equal(dailyLimitFor(200000), 20000);

  // A plan of 100 a month allows 10 a day (3 a minute still applies).
  const start = Date.UTC(2027, 1, 1, 10);
  for (let i = 0; i < 10; i += 1) {
    await reserveAiCall("f.myshopify.com", start + i * 60000, { monthlyAiLimit: 100 });
  }
  await assert.rejects(
    reserveAiCall("f.myshopify.com", start + 11 * 60000, { monthlyAiLimit: 100 }),
    /daily/
  );
});

test("shop/redact fails (non-2xx) when MongoDB is not connected", async () => {
  assert.notEqual(mongoose.connection.readyState, 1);
  await assert.rejects(deleteShopUsage("g.myshopify.com"), /not connected/);

  const originals = [Product.deleteMany, Goal.deleteOne];
  Product.deleteMany = async () => ({ deletedCount: 0 });
  Goal.deleteOne = async () => ({ deletedCount: 0 });

  try {
    let status;
    const res = {
      status(code) { status = code; return this; },
      json() { return this; }
    };

    await redactShop({ body: { shop: "g.myshopify.com" } }, res);
    assert.equal(status, 500);
  } finally {
    [Product.deleteMany, Goal.deleteOne] = originals;
  }
});
