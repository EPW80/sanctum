// One-time, idempotent backfill: move inline base64 media (post.media[].data) into
// GridFS, replacing each item with a { id, type, fileId, size } reference.
// Run: npm run migrate:media   (safe to re-run; a second pass finds nothing to do)
require("dotenv").config();
const mongoose = require("mongoose");

async function main() {
  const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/sanctum";
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: "media" });
  const posts = db.collection("posts");

  function storeDataUri(dataUri) {
    const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUri);
    if (!m) throw new Error("invalid data URI");
    const mime = m[1];
    const buf = Buffer.from(m[2], "base64");
    const fileId = new mongoose.Types.ObjectId();
    return new Promise((resolve, reject) => {
      const ws = bucket.openUploadStreamWithId(fileId, fileId.toString(), {
        contentType: mime,
      });
      ws.on("error", reject);
      ws.on("finish", () => resolve({ fileId, type: mime, size: buf.length }));
      ws.end(buf);
    });
  }

  const cursor = posts.find({ "media.data": { $exists: true } });
  let postCount = 0;
  let fileCount = 0;
  while (await cursor.hasNext()) {
    const post = await cursor.next();
    const media = Array.isArray(post.media) ? post.media : [];
    let changed = false;
    const newMedia = [];
    for (const m of media) {
      if (typeof m.data === "string" && !m.fileId) {
        const stored = await storeDataUri(m.data);
        newMedia.push({
          id: m.id,
          type: stored.type,
          fileId: stored.fileId,
          size: stored.size,
        });
        fileCount++;
        changed = true;
      } else {
        // Already migrated, or no data — strip any stray `data` field.
        const { data, ...rest } = m;
        newMedia.push(rest);
        if (data !== undefined) changed = true;
      }
    }
    if (changed) {
      await posts.updateOne({ _id: post._id }, { $set: { media: newMedia } });
      postCount++;
      console.log(`migrated ${post.postId}: ${media.length} item(s)`);
    }
  }
  console.log(
    `Done. ${postCount} post(s), ${fileCount} file(s) moved to GridFS.`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
