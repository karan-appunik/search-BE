// =========================================================
// SHOPIFY PARTNER API: which plan is a shop on?
// =========================================================
//
// Shopify App Pricing keeps the subscription, so this is the only
// reliable source. Needs (Partner Dashboard > Settings > Partner API
// clients, permission "Manage apps"):
//   PARTNER_ORG_ID, PARTNER_API_TOKEN, SHOPIFY_APP_GID
// =========================================================

const API_VERSION = "2026-07";
const TIMEOUT_MS = 8000;

const QUERY = `
  query ActiveSubscription($appId: ID!, $shopId: ID!) {
    activeSubscription(appId: $appId, shopId: $shopId) {
      trialEndsAt
      items { handle }
    }
  }
`;

/*
 * Resolves to null when the shop has no subscription. Throws on any
 * failure, so an outage is never mistaken for "not paying".
 */
async function fetchActiveSubscription(shopGid) {
  const orgId = process.env.PARTNER_ORG_ID;
  const token = process.env.PARTNER_API_TOKEN;
  const appId = process.env.SHOPIFY_APP_GID;

  if (!orgId || !token || !appId) {
    throw new Error("PARTNER_ORG_ID, PARTNER_API_TOKEN or SHOPIFY_APP_GID is missing");
  }

  const response = await fetch(
    `https://partners.shopify.com/${orgId}/api/${API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token
      },
      body: JSON.stringify({ query: QUERY, variables: { appId, shopId: shopGid } }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    }
  );

  if (!response.ok) {
    throw new Error(`Partner API answered ${response.status}`);
  }

  const body = await response.json();

  if (body.errors?.length || !body.data || !("activeSubscription" in body.data)) {
    throw new Error(body.errors?.[0]?.message || "Partner API returned no data");
  }

  return body.data.activeSubscription;
}

module.exports = { fetchActiveSubscription };
