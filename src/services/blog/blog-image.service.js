const BlogImage = require("../../models/BlogImage");
const { SITE } = require("./blog-site");

// =========================================================
// BLOG IMAGE SERVICE
// =========================================================
//
// Stores cover images exactly as uploaded. The file type is decided
// from the first bytes of the file ("magic bytes"), never from the
// type the browser claims.
// =========================================================

const MAX_IMAGE_BYTES = 1024 * 1024; // 1 MB

const EXT_BY_TYPE = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const TYPE_BY_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

const isPng = (b) =>
  b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const isJpeg = (b) => b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isWebp = (b) =>
  b.length >= 16 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";

const pngSize = (b) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

const jpegSize = (b) => {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = b.readUInt16BE(i + 2);
    // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC) carry the image size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return {};
};

const webpSize = (b) => {
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8 " && b.length >= 30) {
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (kind === "VP8L" && b.length >= 25) {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8X" && b.length >= 30) {
    return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  }
  return {};
};

/*
 * Returns { contentType, ext, width, height } when the bytes really are a
 * PNG, JPEG or WebP, otherwise null.
 */
const detectImage = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  try {
    if (isPng(buffer)) return { contentType: "image/png", ext: "png", ...pngSize(buffer) };
    if (isJpeg(buffer)) return { contentType: "image/jpeg", ext: "jpg", ...jpegSize(buffer) };
    if (isWebp(buffer)) return { contentType: "image/webp", ext: "webp", ...webpSize(buffer) };
  } catch {
    return null;
  }

  return null;
};

const imageUrl = (id, ext) => `${SITE}/blog-images/${id}.${ext}`;

// Our own image URLs look exactly like imageUrl(); anything else is external.
const OWN_URL = new RegExp(`^${SITE.replace(/[.]/g, "\\.")}/blog-images/([a-f0-9]{24})\\.(png|jpg|webp)$`);

const ownedImageId = (url) => {
  const match = OWN_URL.exec(String(url || ""));
  return match ? match[1] : null;
};

/*
 * Returns { image } or { error, status }.
 */
const storeImage = async (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { status: 400, error: "No image received." };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { status: 413, error: "Image is larger than 1 MB." };
  }

  const detected = detectImage(buffer);

  if (!detected) return { status: 400, error: "Only PNG, JPG or WebP images are allowed." };

  const doc = await BlogImage.create({
    data: buffer,
    contentType: detected.contentType,
    size: buffer.length,
    width: detected.width || null,
    height: detected.height || null
  });

  return {
    image: {
      id: String(doc._id),
      url: imageUrl(doc._id, detected.ext),
      width: doc.width,
      height: doc.height,
      size: doc.size
    }
  };
};

const getImage = async (id) => {
  if (!/^[a-f0-9]{24}$/.test(String(id))) return null;
  return BlogImage.findById(id).lean();
};

const deleteImage = async (id) => {
  if (!/^[a-f0-9]{24}$/.test(String(id))) return false;
  const result = await BlogImage.deleteOne({ _id: id });
  return result.deletedCount > 0;
};

module.exports = {
  MAX_IMAGE_BYTES,
  EXT_BY_TYPE,
  TYPE_BY_EXT,
  detectImage,
  imageUrl,
  ownedImageId,
  storeImage,
  getImage,
  deleteImage
};
