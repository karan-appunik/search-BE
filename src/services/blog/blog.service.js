const { Marked } = require("marked");

const BlogPost = require("../../models/BlogPost");

// =========================================================
// BLOG SERVICE
// =========================================================
//
// Validation, Markdown rendering and IndexNow pings for the
// public blog. Only the developer dashboard writes posts (through
// the internal API); the website only reads published ones.
// =========================================================

const SITE = "https://askmerce.space";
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

  return {
    errors,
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
  const query = status === "all" ? {} : { status: "published" };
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
  BlogPost.findOne({ slug: slugify(slug), status: "published" }).lean();

// ---------------------------------------------------------
// WRITE
// ---------------------------------------------------------

const postUrl = (slug) => `${SITE}/blog/${slug}`;

const savePost = async (id, input) => {
  const { errors, data } = validatePostInput(input);

  if (errors.length) return { errors };

  const clash = await BlogPost.findOne({ slug: data.slug, ...(id ? { _id: { $ne: id } } : {}) }).select("_id").lean();

  if (clash) return { errors: ["Another post already uses this URL slug."] };

  const existing = id ? await BlogPost.findById(id) : null;

  if (id && !existing) return { notFound: true };

  const post = existing || new BlogPost();
  const wasPublished = post.status === "published";
  const oldSlug = post.slug;

  Object.assign(post, data, {
    contentHtml: renderMarkdown(data.content),
    readingMinutes: readingMinutes(data.content)
  });

  if (data.status === "published" && !post.publishedAt) {
    post.publishedAt = new Date();
  }

  await post.save();

  if (post.status === "published" || wasPublished) {
    const urls = [`${SITE}/blog`];
    if (post.status === "published") urls.push(postUrl(post.slug));
    if (wasPublished && oldSlug && oldSlug !== post.slug) urls.push(postUrl(oldSlug));
    pingIndexNow(urls);
  }

  return { post: post.toObject() };
};

const deletePost = async (id) => {
  const post = await BlogPost.findByIdAndDelete(id).lean();

  if (post?.status === "published") {
    pingIndexNow([`${SITE}/blog`, postUrl(post.slug)]);
  }

  return Boolean(post);
};

const ensureBlogIndexes = () => BlogPost.syncIndexes();

module.exports = {
  CATEGORIES,
  renderMarkdown,
  validatePostInput,
  listPosts,
  getPostById,
  getPublishedBySlug,
  savePost,
  deletePost,
  ensureBlogIndexes
};
