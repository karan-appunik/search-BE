const { Marked } = require("marked");

const BlogPost = require("../../models/BlogPost");
const { SITE } = require("./blog-site");
const { ownedImageId, deleteImage } = require("./blog-image.service");

// =========================================================
// BLOG SERVICE
// =========================================================
//
// Validation, Markdown rendering and IndexNow pings for the
// public blog. Only the developer dashboard writes posts (through
// the internal API); the website only reads published ones.
// =========================================================

const INDEXNOW_KEY = "da201de9c04a411b9f43aa0912645930";

const CATEGORIES = ["Guides", "Shopify search", "Askmerce updates"];

// ---------------------------------------------------------
// MARKDOWN -> HTML
// ---------------------------------------------------------
//
// Posts are written by the team, but the output is still made
// safe: raw HTML in the Markdown is shown as text, and only
// http(s), mailto and same-site links/images are allowed.
// ---------------------------------------------------------

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

const safeUrl = (href, { allowMailto = false } = {}) => {
  const url = String(href || "").trim();

  if (/^https?:\/\//i.test(url)) return url;
  if (allowMailto && /^mailto:/i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (url.startsWith("#")) return url;

  return "";
};

const headingId = (text) =>
  String(text)
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

const markdown = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },

    heading({ tokens, depth }) {
      // h1 is the post title; content headings start at h2.
      const level = Math.min(Math.max(depth, 2), 4);
      const inner = this.parser.parseInline(tokens);
      const id = headingId(inner);

      return `<h${level}${id ? ` id="${id}"` : ""}>${inner}</h${level}>\n`;
    },

    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      const url = safeUrl(href, { allowMailto: true });

      if (!url) return inner;

      const external = /^https?:\/\//i.test(url) && !url.startsWith(SITE);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      const relAttr = external ? ' target="_blank" rel="noopener noreferrer"' : "";

      return `<a href="${escapeHtml(url)}"${titleAttr}${relAttr}>${inner}</a>`;
    },

    image({ href, title, text }) {
      const url = safeUrl(href);

      if (!url) return escapeHtml(text);

      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";

      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${titleAttr} loading="lazy" decoding="async">`;
    }
  }
});

const renderMarkdown = (content) => markdown.parse(String(content || ""));

const readingMinutes = (content) => {
  const words = String(content || "").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
};

// ---------------------------------------------------------
// VALIDATION
// ---------------------------------------------------------

const slugify = (value) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);

const text = (value, max) => String(value ?? "").trim().slice(0, max);

// ---------------------------------------------------------
// PUBLISH DATE (India time)
// ---------------------------------------------------------
//
// A date picked in the dashboard means 00:00 in India (IST, UTC+05:30)
// on that day. Full ISO timestamps are accepted as they are.
// ---------------------------------------------------------

const IST_OFFSET = "+05:30";

const parsePublishDate = (raw) => {
  const value = String(raw || "").trim();
  if (!value) return null;

  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00${IST_OFFSET}`)
    : /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value) : new Date(NaN);

  if (Number.isNaN(date.getTime())) return null;

  // Reject dates JavaScript would roll over (e.g. 2026-02-31).
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && istDateString(date) !== value) return null;

  return date;
};

// "YYYY-MM-DD" of an instant as seen in India.
const istDateString = (date) =>
  new Date(date.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

// A post is live on the website when it is published and its date has come.
const isLive = (post, now = new Date()) =>
  Boolean(post && post.status === "published" && post.publishedAt && new Date(post.publishedAt) <= now);

const liveQuery = (now = new Date()) => ({ status: "published", publishedAt: { $lte: now } });

/*
 * Returns { errors, data }. `errors` is a list of plain-language
 * messages shown in the dashboard.
 */
const validatePostInput = (input = {}) => {
  const errors = [];

  const title = text(input.title, 200);
  const slug = slugify(input.slug || title);
  const seoTitle = text(input.seoTitle, 200);
  const excerpt = text(input.excerpt, 400);
  const content = String(input.content ?? "");
  const coverImageUrl = text(input.coverImageUrl, 1000);
  const coverImageAlt = text(input.coverImageAlt, 200);
  const category = CATEGORIES.includes(input.category) ? input.category : "Guides";
  const author = text(input.author, 80) || "Askmerce team";
  const status = input.status === "published" ? "published" : "draft";

  const tags = (Array.isArray(input.tags) ? input.tags : String(input.tags || "").split(","))
    .map((tag) => text(tag, 40))
    .filter(Boolean)
    .slice(0, 10);

  if (title.length < 5 || title.length > 120) errors.push("Title must be 5–120 characters.");
  if (!slug) errors.push("URL slug is required.");
  if (seoTitle.length > 70) errors.push("SEO title must be 70 characters or fewer.");
  if (excerpt.length < 50 || excerpt.length > 160) {
    errors.push("Description must be 50–160 characters (it is shown on Google).");
  }
  if (content.trim().length < 100) errors.push("Content is too short (at least 100 characters).");
  if (content.length > 100000) errors.push("Content is too long (100,000 characters max).");
  if (coverImageUrl && !/^https:\/\//i.test(coverImageUrl)) {
    errors.push("Cover image must be an https:// link.");
  }
  if (coverImageUrl && !coverImageAlt) errors.push("Add a short description (alt text) for the cover image.");

  // Optional publish date chosen in the dashboard ("YYYY-MM-DD", India time).
  // Empty = keep the post's date, or now when first published.
  // A date in the past back-dates the post; one in the future schedules it.
  let publishedAt = null;
  const rawDate = text(input.publishedAt, 40);
  if (rawDate) {
    publishedAt = parsePublishDate(rawDate);
    if (!publishedAt) errors.push("Publish date is not a valid date.");
  }

  return {
    errors,
    publishedAt,
    data: {
      title, slug, seoTitle, excerpt, content, coverImageUrl, coverImageAlt,
      category, tags, author, status
    }
  };
};

// ---------------------------------------------------------
// INDEXNOW (tell Bing & co a page changed)
// ---------------------------------------------------------

const pingIndexNow = (urls) => {
  // On by default; set BLOG_INDEXNOW=off when testing locally.
  if (process.env.BLOG_INDEXNOW === "off" || !urls.length) return;

  fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: "askmerce.space",
      key: INDEXNOW_KEY,
      keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`,
      urlList: urls
    }),
    signal: AbortSignal.timeout(10000)
  })
    .then((res) => console.log("[BLOG] IndexNow", res.status, urls.join(", ")))
    .catch((error) => console.warn("[BLOG] IndexNow failed:", error.message));
};

// ---------------------------------------------------------
// READ
// ---------------------------------------------------------

const LIST_FIELDS = "title slug excerpt coverImageUrl coverImageAlt category tags author status publishedAt readingMinutes createdAt updatedAt";

const listPosts = async ({ status = "published", page = 1, limit = 12 } = {}) => {
  // The website only gets live posts; the dashboard ("all") gets everything.
  const query = status === "all" ? {} : liveQuery();
  const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  const sort = status === "all" ? { updatedAt: -1 } : { publishedAt: -1 };

  const [posts, total] = await Promise.all([
    BlogPost.find(query).select(LIST_FIELDS).sort(sort).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    BlogPost.countDocuments(query)
  ]);

  return { posts, total, page: safePage, limit: safeLimit, hasMore: safePage * safeLimit < total };
};

const getPostById = (id) => BlogPost.findById(id).lean();

const getPublishedBySlug = (slug) =>
  BlogPost.findOne({ slug: slugify(slug), ...liveQuery() }).lean();

// ---------------------------------------------------------
// WRITE
// ---------------------------------------------------------

const postUrl = (slug) => `${SITE}/blog/${slug}`;

// Deletes an uploaded image unless another post still uses it.
const removeUnusedImage = async (imageId) => {
  try {
    const stillUsed = await BlogPost.exists({ coverImageUrl: { $regex: `/blog-images/${imageId}\\.` } });
    if (!stillUsed) await deleteImage(imageId);
  } catch (error) {
    console.warn("[BLOG] Could not delete old image:", error.message);
  }
};

const savePost = async (id, input) => {
  const { errors, data, publishedAt } = validatePostInput(input);

  if (errors.length) return { errors };

  const clash = await BlogPost.findOne({ slug: data.slug, ...(id ? { _id: { $ne: id } } : {}) }).select("_id").lean();

  if (clash) return { errors: ["Another post already uses this URL slug."] };

  const existing = id ? await BlogPost.findById(id) : null;

  if (id && !existing) return { notFound: true };

  const post = existing || new BlogPost();
  const wasLive = isLive(post);
  const oldSlug = post.slug;
  const oldPublishedAt = post.publishedAt;
  const oldCoverId = ownedImageId(post.coverImageUrl);

  Object.assign(post, data, {
    contentHtml: renderMarkdown(data.content),
    readingMinutes: readingMinutes(data.content)
  });

  if (publishedAt) {
    // Re-saving with the date already shown in the dashboard keeps the exact time.
    const sameDay = oldPublishedAt && istDateString(new Date(oldPublishedAt)) === istDateString(publishedAt);
    if (!sameDay) post.publishedAt = publishedAt;
  } else if (data.status === "published" && !post.publishedAt) {
    post.publishedAt = new Date();
  }

  await post.save();

  // Search engines are only told about posts that are live right now
  // (never a scheduled one), or that just stopped being live.
  const nowLive = isLive(post);

  if (nowLive || wasLive) {
    const urls = [`${SITE}/blog`];
    if (nowLive) urls.push(postUrl(post.slug));
    if (wasLive && oldSlug && oldSlug !== post.slug) urls.push(postUrl(oldSlug));
    pingIndexNow(urls);
  }

  // A replaced cover image that we uploaded is no longer needed.
  if (oldCoverId && oldCoverId !== ownedImageId(post.coverImageUrl)) {
    await removeUnusedImage(oldCoverId);
  }

  return { post: post.toObject() };
};

const deletePost = async (id) => {
  const post = await BlogPost.findByIdAndDelete(id).lean();

  if (isLive(post)) {
    pingIndexNow([`${SITE}/blog`, postUrl(post.slug)]);
  }

  const coverId = ownedImageId(post?.coverImageUrl);
  if (coverId) await removeUnusedImage(coverId);

  return Boolean(post);
};

const ensureBlogIndexes = () => BlogPost.syncIndexes();

module.exports = {
  CATEGORIES,
  renderMarkdown,
  validatePostInput,
  parsePublishDate,
  istDateString,
  isLive,
  liveQuery,
  listPosts,
  getPostById,
  getPublishedBySlug,
  savePost,
  deletePost,
  ensureBlogIndexes
};
