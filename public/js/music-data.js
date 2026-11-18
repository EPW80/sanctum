// Normalizes lightweight list summaries and legacy full post records alike.
export function tracksForPost(post) {
  const media = post.media || [];
  const audio = post.audio || media.filter((m) => m.type?.startsWith("audio/"));
  const artwork = post.artwork || media.find((m) => m.type?.startsWith("image/"))?.url || "";
  return audio.filter((m) => m.url).map((m, i) => ({
    key: `${post.postId}:${m.id}`, postId: post.postId, mediaId: m.id,
    title: post.title + (audio.length > 1 ? ` · ${i + 1}` : ""),
    artist: post.artist || "sanctum", url: m.url, artwork,
    duration: m.duration, peaks: m.peaks || [],
  }));
}

export function queueStep(index, direction, length) {
  const next = index + direction;
  return next >= 0 && next < length ? next : null;
}

export function collectionFromHash(hash) {
  if (hash.startsWith("#/tracks")) return "tracks";
  if (hash.startsWith("#/archive") || /^#\/(?:\?|tip\/)/.test(hash)) return "archive";
  return "discover";
}

export function waveformPeaks(samples, count = 128) {
  if (!samples.length) return [];
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor(i * samples.length / count);
    const end = Math.max(start + 1, Math.floor((i + 1) * samples.length / count));
    let peak = 0;
    for (let j = start; j < end && j < samples.length; j++) peak = Math.max(peak, Math.abs(samples[j]));
    return Math.min(1, Math.round(peak * 1000) / 1000);
  });
}
