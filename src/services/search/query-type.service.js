// =========================================================
// CONTEXTUAL OR PLAIN SEARCH?
// =========================================================
//
// Contextual = the words only make sense together: a person, a need,
// a budget, an exclusion or a full sentence ("gift for dad", "shoes
// under $80", "red dress not long"). These use AI search.
// Plain = product words ("blue running shoes"). These use keywords.
//
// The word lists are English. In other languages a search is treated
// as contextual when it is long; otherwise keyword search tries first
// and AI steps in when it finds nothing.
// =========================================================

const CONTEXT_WORDS =
  /\b(for|to|that|which|with|without|like|similar|my|me|i|im|we|he|she|her|him|what|who|how|where|when|can|should|need|want|not|except|avoid|instead|rather|goes|matching|something|anything)\b/;

// "under 80" is a budget; "under eye cream" and "over ear" are products.
const PRICE =
  /[$£€₹]\s?\d|\b\d+\s?(usd|gbp|eur|aud|cad|inr|rs|dollars?|pounds?|euros?|rupees?)\b|\b(under|below|less than|up to|between|over|above|max)\s+\d|\b(cheap|cheaper|cheapest|affordable|budget)\b/;

const LONG_SEARCH_WORDS = 5;

function isContextualQuery(query) {
  const text = String(query || "").toLowerCase().replace(/[’']/g, "").trim();
  const words = text.split(/\s+/).filter(Boolean);

  // One word is never a context, whatever the word is.
  if (words.length < 2) {
    return false;
  }

  return (
    text.includes("?") ||
    words.length >= LONG_SEARCH_WORDS ||
    PRICE.test(text) ||
    CONTEXT_WORDS.test(text)
  );
}

module.exports = { isContextualQuery };
