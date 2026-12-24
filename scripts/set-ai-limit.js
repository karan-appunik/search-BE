// Sets the monthly AI searches agreed with an Enterprise store:
//   node scripts/set-ai-limit.js store.myshopify.com 200000
// Run it the way the server runs (same environment variables).
const mongoose = require("mongoose");
const connectDatabase = require("../src/config/database");
const ShopPlan = require("../src/models/ShopPlan");

(async () => {
  const shop = String(process.argv[2] || "").trim().toLowerCase();
  const limit = Number(process.argv[3]);

  if (!shop.endsWith(".myshopify.com") || !Number.isInteger(limit) || limit <= 0) {
    console.error("Usage: node scripts/set-ai-limit.js store.myshopify.com 200000");
    process.exit(1);
  }

  await connectDatabase();
  await ShopPlan.updateOne({ shop }, { $set: { customAiLimit: limit } }, { upsert: true });
  console.log(`${shop}: ${limit} AI searches a month (used on the Enterprise plan)`);
  await mongoose.disconnect();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
