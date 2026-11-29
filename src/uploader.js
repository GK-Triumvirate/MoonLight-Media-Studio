// Direct MoonLight board uploader using MoonLight's File Manager HTTP API:
//   POST http://<host>/api/dir?path=<dir>
//   POST http://<host>/api/file?path=<fullPath>

export function normalizeBoardBase(rawHost) {
  let host = (rawHost || "").trim();
  if (!host) throw new Error("Enter a MoonLight board IP or hostname (e.g. 192.168.1.50 or moonlight.local)");
  if (!/^https?:\/\//i.test(host)) host = `http://${host}`;
  return host.replace(/\/+$/, "");
}

export function isMixedContentBlocked(baseUrl) {
  if (typeof window === "undefined") return false;
  return window.location.protocol === "https:" && baseUrl.startsWith("http://");
}

export function buildTargetPath(storage, extension, filename) {
  const cleanName = (filename || `clip.${extension}`)
    .trim()
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  const withExt = cleanName.toLowerCase().endsWith(`.${extension}`) ? cleanName : `${cleanName}.${extension}`;
  const isGif = extension === "gif";
  const folder = storage === "sd" ? (isGif ? "/sd/gifs" : "/sd/videos") : isGif ? "/gifs" : "/videos";
  return { folder, fullPath: `${folder}/${withExt}`, filename: withExt };
}

export function buildCurlCommand(rawHost, fullPath, localFilename) {
  let base;
  try {
    base = normalizeBoardBase(rawHost);
  } catch {
    base = "http://moonlight.local";
  }
  const folder = fullPath.slice(0, fullPath.lastIndexOf("/"));
  return `curl -X POST "${base}/api/dir?path=${encodeURIComponent(folder)}" && curl -X POST --data-binary "@${localFilename}" "${base}/api/file?path=${encodeURIComponent(fullPath)}"`;
}

export async function pingMoonLightBoard(rawHost) {
  const base = normalizeBoardBase(rawHost);
  if (isMixedContentBlocked(base)) {
    throw new Error("Blocked by HTTPS mixed-content policy — open this app locally over HTTP to connect directly to LAN boards.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base}/api/state`, { signal: controller.signal });
    if (!res.ok) throw new Error(`Board responded HTTP ${res.status}`);
    const data = await res.json().catch(() => null);
    return { ok: true, base, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadToMoonLight({ rawHost, storage, extension, filename, bytes, onProgress }) {
  const base = normalizeBoardBase(rawHost);
  if (isMixedContentBlocked(base)) {
    throw new Error("Browsers block HTTPS → HTTP LAN uploads. Open index.html locally (http://localhost) or copy the curl command below.");
  }
  const { folder, fullPath } = buildTargetPath(storage, extension, filename);

  // Ensure destination folder exists (ignore 409 / already exists)
  try {
    await fetch(`${base}/api/dir?path=${encodeURIComponent(folder)}`, { method: "POST" });
  } catch {
    // Non-fatal; board may already have the directory
  }

  // Use XMLHttpRequest so we get real upload progress events
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${base}/api/file?path=${encodeURIComponent(fullPath)}`, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (ev) => {
      if (onProgress && ev.lengthComputable) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed (HTTP ${xhr.status}): ${xhr.responseText || xhr.statusText}`));
      }
    };
    xhr.onerror = () => reject(new Error(`Could not reach ${base}. Check IP/hostname and ensure the board is on the same WiFi/LAN.`));
    xhr.send(bytes);
  });

  return { base, folder, fullPath };
}
