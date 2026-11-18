// Shared byte-range behavior for GridFS and unmigrated inline attachments.
function streamMedia(req, res, { mime, total, open, safe, cache = "public, max-age=31536000, immutable" }) {
  res.set("Content-Type", safe ? mime : "application/octet-stream");
  res.set("Content-Disposition", safe ? "inline" : "attachment");
  res.set("Accept-Ranges", "bytes");
  res.set("Cache-Control", cache);
  res.set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'");
  let start = 0, end = total - 1;
  const invalid = () => { res.set("Content-Range", `bytes */${total}`); return res.status(416).end(); };
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!match || !(total > 0)) return invalid();
    if (match[1] === "") {
      const suffix = Number(match[2]);
      if (!(suffix > 0)) return invalid();
      start = Math.max(0, total - suffix);
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) return invalid();
    res.status(206);
    res.set("Content-Range", `bytes ${start}-${end}/${total}`);
  }
  res.set("Content-Length", String(Math.max(0, end - start + 1)));
  const stream = open(start, end + 1);
  res.once("close", () => stream.destroy());
  stream.on("error", () => res.destroy()).pipe(res);
}

module.exports = { streamMedia };
