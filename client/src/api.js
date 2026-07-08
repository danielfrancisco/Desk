const TOKEN_KEY = "desk_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

async function request(path, { method = "GET", body, formData } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: formData || (body ? JSON.stringify(body) : undefined),
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    // Session died mid-use (expired token) → back to login; the org's
    // subscription lapsed mid-use → the billing page explains it. Auth
    // endpoints are excluded so a wrong password doesn't bounce the page.
    if (res.status === 401 && token && !path.startsWith("/auth/")) {
      clearToken();
      window.location.assign("/login");
    } else if (res.status === 402 && window.location.pathname !== "/subscribe") {
      window.location.assign("/subscribe");
    }
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: "POST", body }),
  patch: (path, body) => request(path, { method: "PATCH", body }),
  delete: (path) => request(path, { method: "DELETE" }),
  upload: (path, formData) => request(path, { method: "POST", formData }),
};

// Fetches a protected file's bytes (with the auth header) as an object URL, for
// inline display like image thumbnails. The caller should URL.revokeObjectURL it.
export async function fileObjectUrl(fileId) {
  const res = await fetch(`/api/files/${fileId}/raw`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) throw new Error("Failed to load file");
  return URL.createObjectURL(await res.blob());
}

// Downloads a protected file by fetching it with the auth header.
export async function downloadFile(fileId, fallbackName = "file") {
  const res = await fetch(`/api/files/${fileId}/download`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) throw new Error("Download failed");
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = match ? decodeURIComponent(match[1]) : fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
