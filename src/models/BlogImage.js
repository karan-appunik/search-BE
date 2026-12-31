const mongoose = require("mongoose");

// =========================================================
// BLOG IMAGE
// =========================================================
//
// Cover images uploaded from the developer dashboard. Stored as-is
// (no resizing) and served by the website at /blog-images/<id>.<ext>.
// Max 1 MB each, so keeping the bytes in MongoDB is fine.
// =========================================================

const blogImageSchema = new mongoose.Schema(
  {
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true, enum: ["image/png", "image/jpeg", "image/webp"] },
    size: { type: Number, required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    createdAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);

module.exports = mongoose.models.BlogImage || mongoose.model("BlogImage", blogImageSchema);
