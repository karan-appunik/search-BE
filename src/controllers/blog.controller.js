const mongoose = require("mongoose");

const blog = require("../services/blog/blog.service");
const images = require("../services/blog/blog-image.service");
const BlogPost = require("../models/BlogPost");

// =========================================================
// BLOG (internal API)
// =========================================================
//
// Called by the developer dashboard (write) and the website
// (read published posts). Every route needs the internal secret.
// =========================================================

const isId = (value) => mongoose.isValidObjectId(value);

// Strict 24-hex id (also keeps the id safe to use inside a regex).
const isHexId = (value) => /^[a-f0-9]{24}$/.test(String(value));

const fail = (res, status, message, extra = {}) =>
  res.status(status).json({ success: false, message, ...extra });

const handle = (name, fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (error) {
    console.error(`[BLOG] ${name} failed:`, error);
    return fail(res, 500, "Blog request failed");
  }
};

const listPosts = handle("list", async (req, res) => {
  const { status, page, limit } = req.query;
  const data = await blog.listPosts({ status: status === "all" ? "all" : "published", page, limit });
  return res.json({ success: true, data });
});

const getPost = handle("get", async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Post not found");
  const post = await blog.getPostById(req.params.id);
  if (!post) return fail(res, 404, "Post not found");
  return res.json({ success: true, data: post });
});

const getPublishedPost = handle("get published", async (req, res) => {
  const post = await blog.getPublishedBySlug(req.params.slug);
  if (!post) return fail(res, 404, "Post not found");
  return res.json({ success: true, data: post });
});

const savePost = (mode) => handle(mode, async (req, res) => {
  const id = mode === "update" ? req.params.id : null;

  if (mode === "update" && !isId(id)) return fail(res, 404, "Post not found");

  const result = await blog.savePost(id, req.body || {});

  if (result.notFound) return fail(res, 404, "Post not found");
  if (result.errors) return fail(res, 400, result.errors[0], { errors: result.errors });

  return res.status(mode === "create" ? 201 : 200).json({ success: true, data: result.post });
});

const deletePost = handle("delete", async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 404, "Post not found");
  const deleted = await blog.deletePost(req.params.id);
  if (!deleted) return fail(res, 404, "Post not found");
  return res.json({ success: true });
});

const previewPost = handle("preview", async (req, res) => {
  const content = String(req.body?.content ?? "").slice(0, 100000);
  return res.json({ success: true, data: { html: blog.renderMarkdown(content) } });
});

// ---- cover images ----

const uploadImage = handle("image upload", async (req, res) => {
  const result = await images.storeImage(Buffer.isBuffer(req.body) ? req.body : null);
  if (result.error) return fail(res, result.status, result.error);
  return res.status(201).json({ success: true, data: result.image });
});

const getImage = handle("image get", async (req, res) => {
  const image = await images.getImage(req.params.id);
  if (!image) return fail(res, 404, "Image not found");

  const bytes = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data.buffer);

  res.set("Content-Type", image.contentType);
  res.set("Content-Length", String(bytes.length));
  res.set("X-Content-Type-Options", "nosniff");
  return res.send(bytes);
});

const deleteImage = handle("image delete", async (req, res) => {
  if (!isHexId(req.params.id)) return fail(res, 404, "Image not found");

  // Never delete an image a post still shows.
  const inUse = await BlogPost.exists({ coverImageUrl: { $regex: `/blog-images/${req.params.id}\\.` } });
  if (inUse) return fail(res, 409, "This image is used by a post.");

  const deleted = await images.deleteImage(req.params.id);
  if (!deleted) return fail(res, 404, "Image not found");
  return res.json({ success: true });
});

const listCategories = (req, res) => res.json({ success: true, data: blog.CATEGORIES });

module.exports = {
  listPosts,
  getPost,
  getPublishedPost,
  createPost: savePost("create"),
  updatePost: savePost("update"),
  deletePost,
  previewPost,
  listCategories,
  uploadImage,
  getImage,
  deleteImage
};
