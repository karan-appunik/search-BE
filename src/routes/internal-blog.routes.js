const express = require("express");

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

module.exports = router;
