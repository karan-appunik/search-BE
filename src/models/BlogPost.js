const mongoose = require("mongoose");

// =========================================================
// BLOG POST
// =========================================================
//
// Articles for the public blog at askmerce.space/blog. Written
// in the developer dashboard (Markdown) and read by the website.
// `contentHtml` is rendered from `content` on every save, so the
// website never has to render Markdown itself.
// =========================================================

const blogPostSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },

    // URL part: askmerce.space/blog/<slug>
    slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 100 },

    // Optional title for Google / browser tab (defaults to title).
    seoTitle: { type: String, default: "", trim: true, maxlength: 70 },

    // Meta description + summary on the blog list.
    excerpt: { type: String, required: true, trim: true, maxlength: 160 },

    content: { type: String, required: true, maxlength: 100000 },
    contentHtml: { type: String, default: "" },

    coverImageUrl: { type: String, default: "", trim: true, maxlength: 1000 },
    coverImageAlt: { type: String, default: "", trim: true, maxlength: 200 },

    category: { type: String, default: "Guides", trim: true, maxlength: 40 },
    tags: { type: [String], default: [] },
    author: { type: String, default: "Askmerce team", trim: true, maxlength: 80 },

    status: { type: String, enum: ["draft", "published"], default: "draft" },
    publishedAt: { type: Date, default: null },
    readingMinutes: { type: Number, default: 1 }
  },
  { timestamps: true }
);

blogPostSchema.index({ slug: 1 }, { unique: true });
blogPostSchema.index({ status: 1, publishedAt: -1 });

module.exports = mongoose.models.BlogPost || mongoose.model("BlogPost", blogPostSchema);
