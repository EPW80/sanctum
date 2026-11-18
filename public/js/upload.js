import { getToken } from "./auth.js";
import { apiErrorMessage } from "./utils.js";

// XHR supplies upload progress and cancellation; regular API reads use fetch.
export function uploadPost(method, path, body, onProgress) {
  const form = new FormData();
  const files = [];
  const media = body.media.map(({ file, url, ...item }) => {
    // Editing a legacy post alongside a new upload must not put its base64
    // attachments in the small JSON metadata field. Stream those as files too.
    if (!file && typeof item.data === "string") {
      const match = /^data:([^;,]+);base64,(.+)$/s.exec(item.data);
      if (!match) throw new Error("invalid legacy attachment");
      const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
      file = new File([bytes], "legacy-media", { type: match[1] });
      delete item.data;
    }
    if (file) {
      const upload = `media_${item.id}`;
      files.push([upload, file]);
      return { ...item, upload };
    }
    return item;
  });
  form.append("post", JSON.stringify({ ...body, media }));
  for (const [name, file] of files) form.append(name, file, file.name);
  const xhr = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    xhr.open(method, `/api${path}`);
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100));
    };
    xhr.onload = () => {
      let data;
      try { data = JSON.parse(xhr.responseText); } catch { /* proxy error page */ }
      if (xhr.status < 200 || xhr.status >= 300) reject(new Error(apiErrorMessage(xhr.status, data)));
      else if (!data?.post) reject(new Error("unexpected response from server"));
      else resolve(data);
    };
    xhr.onerror = () => reject(new Error("network error — check your connection"));
    xhr.ontimeout = () => reject(new Error("Upload timed out. Try again on a faster connection."));
    xhr.onabort = () => reject(new Error("Upload cancelled. Your selected files are ready to try again."));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
