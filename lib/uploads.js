const Busboy = require("busboy");
const { randomBytes } = require("node:crypto");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const AUDIO_MAX = 100 * 1024 * 1024;
const OTHER_MAX = 12 * 1024 * 1024;
const SAFE_TYPE = /^(image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i;

// Files belong to this request until its post write succeeds. The close handler
// also covers disconnected clients and validation failures in downstream routes.
function multipartPosts(getBucket) {
  return async (req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    const bucket = getBucket();
    if (!bucket) return res.status(503).json({ error: "media unavailable" });
    let parser;
    try {
      parser = Busboy({ headers: req.headers, limits: {
        fileSize: AUDIO_MAX + 1, files: 10, fields: 1, fieldSize: 256 * 1024, parts: 11,
      } });
    } catch { return res.status(400).json({ error: "invalid multipart request" }); }
    const files = new Map();
    const writes = [];
    const streams = [];
    let metadata, failure, cleaned = false;
    const fail = (message, status = 400) => { failure ||= { message, status }; };
    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      await Promise.allSettled(writes);
      if (!req.mediaCommitted) await Promise.allSettled([...files.values()].map((f) => bucket.delete(f.fileId)));
    };
    res.once("close", () => { if (!req.uploadsHandedOff) void cleanup(); });
    req.once("aborted", () => {
      fail("upload cancelled");
      streams.forEach((s) => s.destroy());
      parser.destroy();
      void cleanup();
    });
    parser.on("field", (name, value, info) => {
      if (name !== "post" || metadata !== undefined || info.valueTruncated) return fail("invalid post metadata");
      try {
        metadata = JSON.parse(value);
        if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) fail("invalid post metadata");
      } catch { fail("invalid post metadata"); }
    });
    parser.on("file", (name, stream, info) => {
      const mime = info.mimeType;
      if (!/^(audio|artwork|media_[\w-]+)$/.test(name) || files.has(name) || !SAFE_TYPE.test(mime)
        || (name === "audio" && !mime.startsWith("audio/"))
        || (name === "artwork" && !mime.startsWith("image/"))) {
        fail("unsupported or duplicate upload"); stream.resume(); return;
      }
      let ws;
      try { ws = bucket.openUploadStream(randomBytes(16).toString("hex"), { contentType: mime }); }
      catch { fail("media storage unavailable", 503); stream.resume(); return; }
      const file = { fileId: ws.id, type: mime, size: 0 };
      files.set(name, file);
      streams.push(stream, ws);
      stream.on("limit", () => fail("audio exceeds 100MB limit", 413));
      const meter = new Transform({ transform(chunk, encoding, cb) {
        file.size += chunk.length;
        if (file.size > (mime.startsWith("audio/") ? AUDIO_MAX : OTHER_MAX)) {
          fail(mime.startsWith("audio/") ? "audio exceeds 100MB limit" : "media exceeds 12MB limit", 413);
          cb(); // Drain the multipart part so parser close and cleanup still run.
        } else cb(null, chunk);
      } });
      writes.push(pipeline(stream, meter, ws).catch(() => {
        fail("could not store upload", 503);
        // A failed destination destroys the file stream. Stop parsing instead
        // of waiting forever for Busboy's remaining file parts to be consumed.
        req.unpipe(parser);
        parser.destroy();
        req.resume();
      }));
    });
    for (const event of ["filesLimit", "fieldsLimit", "partsLimit"]) parser.on(event, () => fail("too many upload parts"));
    parser.on("error", () => fail("incomplete multipart upload"));
    parser.once("close", async () => {
      await Promise.allSettled(writes);
      if (req.aborted) return;
      if (!metadata || !Array.isArray(metadata.media)) fail("post metadata with media required");
      if (!failure) {
        const used = new Set();
        metadata.media = metadata.media.map((m) => {
          if (!m || typeof m !== "object") { fail("invalid media"); return m; }
          if (!m.upload) return m;
          const stored = files.get(m.upload);
          if (!stored || used.has(m.upload)) { fail("upload missing or referenced twice"); return m; }
          used.add(m.upload);
          return { ...m, ...stored, fileId: String(stored.fileId), upload: undefined };
        });
        if (used.size !== files.size) fail("unreferenced uploaded file");
      }
      if (failure) {
        await cleanup();
        if (!res.destroyed) res.status(failure.status).json({ error: failure.message });
        return;
      }
      req.body = metadata;
      req.uploadsHandedOff = true;
      req.cleanupUploads = cleanup;
      next();
    });
    req.pipe(parser);
  };
}

module.exports = { multipartPosts, AUDIO_MAX, OTHER_MAX };
