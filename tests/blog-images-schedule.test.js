const { test, mock, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// =========================================================
// Blog cover images + publish date / scheduling.
// No database: model methods are replaced with stubs, so this
// can never touch a real MongoDB.
// =========================================================

delete process.env.BLOG_INDEXNOW; // pings stay enabled; fetch is stubbed below

const BlogPost = require("../src/models/BlogPost");
const BlogImage = require("../src/models/BlogImage");
const blog = require("../src/services/blog/blog.service");
const images = require("../src/services/blog/blog-image.service");

afterEach(() => mock.restoreAll());

// ---- tiny real files ----
const png = (w = 1200, h = 630) => {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const jpeg = (w = 1200, h = 630) => {
  const b = Buffer.alloc(40);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]).copy(b, 0); // APP0, length 4
  Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08]).copy(b, 8); // SOF0
  b.writeUInt16BE(h, 13);
  b.writeUInt16BE(w, 15);
  return b;
};
const webp = (w = 1200, h = 630) => {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "ascii");
  b.write("WEBP", 8, "ascii");
  b.write("VP8X", 12, "ascii");
  b.writeUIntLE(w - 1, 24, 3);
  b.writeUIntLE(h - 1, 27, 3);
  return b;
};

// ---- publish date ----

test("date: YYYY-MM-DD means midnight India time", () => {
  assert.equal(blog.parsePublishDate("2026-03-05").toISOString(), "2026-03-04T18:30:00.000Z");
  assert.equal(blog.istDateString(blog.parsePublishDate("2026-03-05")), "2026-03-05");
});

test("date: bad or impossible dates are rejected", () => {
  assert.equal(blog.parsePublishDate("nope"), null);
  assert.equal(blog.parsePublishDate("2026-02-31"), null);
  assert.equal(blog.parsePublishDate("05/03/2026"), null);
});

test("date: a future date is now accepted by validation", () => {
  const { errors, publishedAt } = blog.validatePostInput({
    title: "Scheduled post title",
    excerpt: "x".repeat(60),
    content: "y".repeat(120),
    publishedAt: "2099-01-01"
  });
  assert.deepEqual(errors, []);
  assert.equal(publishedAt.toISOString(), "2098-12-31T18:30:00.000Z");
});

test("live: only published posts whose date has come are live", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  assert.equal(blog.isLive({ status: "published", publishedAt: new Date("2026-05-01") }, now), true);
  assert.equal(blog.isLive({ status: "published", publishedAt: new Date("2026-07-01") }, now), false);
  assert.equal(blog.isLive({ status: "draft", publishedAt: new Date("2026-05-01") }, now), false);
  assert.equal(blog.isLive({ status: "published", publishedAt: null }, now), false);
});

const chain = (result) => ({ select: () => chain(result), sort: () => chain(result), skip: () => chain(result), limit: () => chain(result), lean: async () => result });

test("read: website list hides future posts, dashboard list shows all", async () => {
  const queries = [];
  mock.method(BlogPost, "find", (q) => { queries.push(q); return chain([]); });
  mock.method(BlogPost, "countDocuments", async () => 0);

  await blog.listPosts({ status: "published" });
  await blog.listPosts({ status: "all" });

  assert.equal(queries[0].status, "published");
  assert.ok(queries[0].publishedAt.$lte instanceof Date);
  assert.deepEqual(queries[1], {});
});

test("read: by-slug lookup only finds live posts", async () => {
  let query;
  mock.method(BlogPost, "findOne", (q) => { query = q; return chain(null); });
  await blog.getPublishedBySlug("my-post");
  assert.equal(query.slug, "my-post");
  assert.equal(query.status, "published");
  assert.ok(query.publishedAt.$lte instanceof Date);
});

// ---- images ----

test("images: PNG, JPEG and WebP are recognised from their bytes, with size", () => {
  assert.deepEqual(images.detectImage(png()), { contentType: "image/png", ext: "png", width: 1200, height: 630 });
  assert.deepEqual(images.detectImage(jpeg(800, 400)), { contentType: "image/jpeg", ext: "jpg", width: 800, height: 400 });
  assert.deepEqual(images.detectImage(webp()), { contentType: "image/webp", ext: "webp", width: 1200, height: 630 });
});

test("images: fake files are rejected whatever they claim to be", async () => {
  assert.equal(images.detectImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  assert.equal(images.detectImage(Buffer.from("GIF89a" + "x".repeat(40))), null);
  assert.equal(images.detectImage(Buffer.alloc(3)), null);

  const create = mock.method(BlogImage, "create", async () => ({}));
  const result = await images.storeImage(Buffer.from("#!/bin/sh\necho hi\n" + "x".repeat(40)));
  assert.equal(result.status, 400);
  assert.equal(create.mock.callCount(), 0);
});

test("images: files over 1 MB are rejected", async () => {
  const create = mock.method(BlogImage, "create", async () => ({}));
  const big = Buffer.concat([png(), Buffer.alloc(images.MAX_IMAGE_BYTES)]);
  const result = await images.storeImage(big);
  assert.equal(result.status, 413);
  assert.equal(create.mock.callCount(), 0);
});

test("images: a good upload is stored as-is and gets a public website URL", async () => {
  const file = png();
  let saved;
  mock.method(BlogImage, "create", async (doc) => { saved = doc; return { ...doc, _id: "a".repeat(24) }; });

  const { image } = await images.storeImage(file);

  assert.ok(saved.data.equals(file));
  assert.equal(saved.contentType, "image/png");
  assert.equal(image.url, `https://askmerce.space/blog-images/${"a".repeat(24)}.png`);
  assert.equal(images.ownedImageId(image.url), "a".repeat(24));
  assert.equal(images.ownedImageId("https://example.com/blog-images/" + "a".repeat(24) + ".png"), null);
});

// ---- save: image cleanup + IndexNow ----

const input = (over = {}) => ({
  title: "A perfectly fine post title",
  slug: "fine-post",
  excerpt: "x".repeat(60),
  content: "y".repeat(120),
  status: "published",
  ...over
});

const fakeExisting = (over = {}) => ({
  status: "published",
  slug: "fine-post",
  publishedAt: new Date("2026-01-01T00:00:00Z"),
  coverImageUrl: `https://askmerce.space/blog-images/${"b".repeat(24)}.png`,
  coverImageAlt: "old",
  save: async () => {},
  toObject() { return { ...this }; },
  ...over
});

const stubSave = (existing) => {
  mock.method(BlogPost, "findOne", () => chain(null)); // no slug clash
  mock.method(BlogPost, "findById", async () => existing);
};

test("save: replacing an uploaded cover deletes the old image", async () => {
  const deleteOne = mock.method(BlogImage, "deleteOne", async () => ({ deletedCount: 1 }));
  mock.method(BlogPost, "exists", async () => null);
  stubSave(fakeExisting());
  mock.method(globalThis, "fetch", async () => ({ status: 200 }));

  const out = await blog.savePost("1".repeat(24), input({
    coverImageUrl: "https://cdn.example.com/new.jpg", coverImageAlt: "new"
  }));

  assert.ok(!out.errors);
  assert.equal(deleteOne.mock.callCount(), 1);
  assert.deepEqual(deleteOne.mock.calls[0].arguments[0], { _id: "b".repeat(24) });
});

test("save: keeping the same cover deletes nothing", async () => {
  const deleteOne = mock.method(BlogImage, "deleteOne", async () => ({ deletedCount: 1 }));
  mock.method(BlogPost, "exists", async () => null);
  const existing = fakeExisting();
  stubSave(existing);
  mock.method(globalThis, "fetch", async () => ({ status: 200 }));

  await blog.savePost("1".repeat(24), input({ coverImageUrl: existing.coverImageUrl, coverImageAlt: "alt" }));
  assert.equal(deleteOne.mock.callCount(), 0);
});

test("delete: removing a post removes its uploaded cover (not external ones)", async () => {
  const deleteOne = mock.method(BlogImage, "deleteOne", async () => ({ deletedCount: 1 }));
  mock.method(BlogPost, "exists", async () => null);
  mock.method(globalThis, "fetch", async () => ({ status: 200 }));
  mock.method(BlogPost, "findByIdAndDelete", () => chain(fakeExisting()));
  await blog.deletePost("1".repeat(24));
  assert.equal(deleteOne.mock.callCount(), 1);

  mock.method(BlogPost, "findByIdAndDelete", () => chain(fakeExisting({ coverImageUrl: "https://cdn.example.com/a.png" })));
  await blog.deletePost("1".repeat(24));
  assert.equal(deleteOne.mock.callCount(), 1);
});

test("save: a future-dated post is not sent to search engines; a live one is", async () => {
  const fetchStub = mock.method(globalThis, "fetch", async () => ({ status: 200 }));
  mock.method(BlogPost, "findOne", () => chain(null));

  // new future post (BlogPost document save is stubbed)
  mock.method(BlogPost.prototype, "save", async function () { return this; });
  const future = await blog.savePost(null, input({ slug: "future-post", publishedAt: "2099-01-01" }));
  assert.ok(!future.errors);
  assert.equal(fetchStub.mock.callCount(), 0);

  const live = await blog.savePost(null, input({ slug: "live-post", publishedAt: "2020-01-01" }));
  assert.ok(!live.errors);
  assert.equal(fetchStub.mock.callCount(), 1);
});

test("save: re-saving with the date already shown keeps the exact publish time", async () => {
  const exact = new Date("2026-01-01T09:41:00Z"); // 15:11 IST on 1 Jan
  const existing = fakeExisting({ publishedAt: exact });
  stubSave(existing);
  mock.method(BlogPost, "exists", async () => null);
  mock.method(globalThis, "fetch", async () => ({ status: 200 }));

  const out = await blog.savePost("1".repeat(24), input({ publishedAt: "2026-01-01", coverImageUrl: existing.coverImageUrl, coverImageAlt: "a" }));
  assert.equal(out.post.publishedAt.getTime(), exact.getTime());
});
