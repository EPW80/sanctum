// Server-injected via the #sanctum-config JSON block (see serveIndex in server.js).
const CONFIG = JSON.parse(document.getElementById("sanctum-config").textContent);
export const CATEGORIES = CONFIG.categories;
export const REACTIONS = CONFIG.reactions;
// False when STRIPE_SECRET_KEY is unset, so the tip pill stays hidden.
export const TIPS_ENABLED = CONFIG.tipsEnabled;

export const ANALYTICS_ENABLED = CONFIG.analyticsEnabled !== false;
export const AI_ENABLED = CONFIG.aiEnabled === true;
