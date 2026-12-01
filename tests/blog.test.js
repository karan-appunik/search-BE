const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

process.env.BLOG_INDEXNOW = "off";

const BlogPost = require("../src/models/BlogPost");
const blog = require("../src/services/blog/blog.service");

// =========================================================
// Blog: Markdown safety (no DB) and save/publish rules (DB).
// Test posts use the "test-blog-" slug prefix and are removed.
// =========================================================

const PREFIX = "test-blog-";

const validPost = (overrides = {}) => ({
  title: "Why your Shopify search shows No results",
  slug: `${PREFIX}${Date.now()}`,
  excerpt: "The most common reasons Shopify search finds nothing, and simple ways to fix each one today.",
  content: "## Intro\n\n" + "Shoppers search in their own words. ".repeat(10),
  category: "Guides",
  ...overrides
});

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  await blog.ensureBlogIndexes();
  await BlogPost.deleteMany({ slug: { $regex: `^${PREFIX}` } });
});

after(async () => {
  await BlogPost.deleteMany({ slug: { $regex: `^${PREFIX}` } });
  await mongoose.disconnect();
});

test("markdown: raw HTML is shown as text, never run", () => {
  const html = blog.renderMarkdown("<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>");
  assert.ok(!html.includes("<script"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("markdown: unsafe links and images are dropped, safe ones kept", () => {
  const html = blog.renderMarkdown(
    "[bad](javascript:alert(1)) [ok](/blog) [ext](https://example.com) ![x](javascript:1) ![y](https://cdn.example.com/a.png)"
  );
  assert.ok(!html.includes("javascript:"));
  assert.ok(html.includes('href="/blog"'));
  assert.ok(html.includes('rel="noopener noreferrer"'));
  assert.ok(html.includes('src="https://cdn.example.com/a.png"'));
});

test("markdown: '# heading' becomes h2 (the post title is the only h1)", () => {
  assert.ok(blog.renderMarkdown("# Hello").startsWith('<h2 id="hello">'));
});

test("validation: explains every problem in plain words", () => {
  const { errors } = blog.validatePostInput({ title: "Hi", excerpt: "short", content: "x" });
  assert.equal(errors.length, 3);
});

test("save: a draft has no publish date; publishing sets it once", async () => {
  const draft = await blog.savePost(null, validPost({ status: "draft" }));
  assert.equal(draft.post.status, "draft");
  assert.equal(draft.post.publishedAt, null);
  assert.ok(draft.post.contentHtml.includes("<h2"));

  const published = await blog.savePost(String(draft.post._id), { ...validPost({ slug: draft.post.slug }), status: "published" });
  assert.ok(published.post.publishedAt instanceof Date);

  const again = await blog.savePost(String(draft.post._id), { ...validPost({ slug: draft.post.slug }), status: "published" });
  assert.equal(again.post.publishedAt.getTime(), published.post.publishedAt.getTime());
});

test("save: two posts can't share a URL slug", async () => {
  const slug = `${PREFIX}dup-${Date.now()}`;
  await blog.savePost(null, validPost({ slug }));
  const second = await blog.savePost(null, validPost({ slug }));
  assert.deepEqual(second.errors, ["Another post already uses this URL slug."]);
});

test("read: the website only sees published posts", async () => {
  const slug = `${PREFIX}hidden-${Date.now()}`;
  await blog.savePost(null, validPost({ slug, status: "draft" }));
  assert.equal(await blog.getPublishedBySlug(slug), null);

  const list = await blog.listPosts({ status: "published", limit: 100 });
  assert.ok(!list.posts.some((p) => p.slug === slug));
});
