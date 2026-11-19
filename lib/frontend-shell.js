const fs = require("node:fs");

// Static JS/CSS are read from disk by Express. Development must refresh the
// shell too, so markup and scripts cannot drift while the server stays running.
function createShellReader(filename, { cache = false } = {}) {
  const cached = cache ? fs.readFileSync(filename, "utf8") : null;
  return () => cache ? cached : fs.readFileSync(filename, "utf8");
}

module.exports = { createShellReader };
