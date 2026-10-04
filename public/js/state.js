// === State ===
export const state = {
  category: null,
  q: "",
  tag: null,
  posts: [],
  hasMore: false,
  nextCursor: null,
  loadingMore: false,
  // Per-category totals from GET /api/counts (null until fetched / on failure,
  // in which case the category tabs render without counts).
  counts: null,
  editingId: null,
  pendingMedia: [],
};
