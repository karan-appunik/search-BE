const express = require("express");

const { MAX_IMAGE_BYTES } = require("../services/blog/blog-image.service");
const { internalAuth } = require("../middleware/internal-auth");
const blog = require("../controllers/blog.controller");

const router = express.Router();

// Same shared-secret protection as every other internal route.
router.use(internalAuth);

router.get("/categories", blog.listCategories);
router.get("/posts", blog.listPosts);
router.get("/posts/:id", blog.getPost);
router.get("/published/:slug", blog.getPublishedPost);
router.post("/posts", blog.createPost);
router.put("/posts/:id", blog.updatePost);
router.delete("/posts/:id", blog.deletePost);
router.post("/preview", blog.previewPost);

// Cover images: the raw file bytes are the request body (no JSON/base64).
// The size limit applies to this route only. The real file type is checked
// from the bytes in the service, not from the Content-Type header.
router.post("/images", express.raw({ type: () => true, limit: MAX_IMAGE_BYTES }), blog.uploadImage);
router.get("/images/:id", blog.getImage);
router.delete("/images/:id", blog.deleteImage);

// Body-parser errors (too large, etc.) as JSON like every other answer here.
router.use((error, req, res, next) => {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Image is larger than 1 MB." });
  }
  return next(error);
});

module.exports = router;
