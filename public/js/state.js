// === State ===
export const state = {
  category: null,
  year: null,
  summary: null,
  q: "",
  tag: null,
  posts: [],
  hasMore: false,
  nextCursor: null,
  // Search results page by offset instead of the date cursor.
  nextOffset: null,
  loadingMore: false,
  // Per-category totals from GET /api/counts (null until fetched / on failure,
  // in which case the category tabs render without counts).
  counts: null,
  editingId: null,
  pendingMedia: [],
};
