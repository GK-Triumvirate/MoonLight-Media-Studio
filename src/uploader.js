// Direct MoonLight board uploader using MoonLight's File Manager HTTP API:
//   POST http://<host>/api/dir?path=<dir>
//   POST http://<host>/api/file?path=<fullPath>

import { normalizeMirror, normalizeRotate, normalizeShape } from "./wall-model.js";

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

export function buildMllTargetPath(filename) {
  const cleanName = (filename || "custom.mll")
    .trim()
    .replace(/^\/+/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  const withExt = cleanName.toLowerCase().endsWith(".mll") ? cleanName : `${cleanName}.mll`;
  return { folder: "/moonlive", fullPath: `/moonlive/${withExt}`, filename: withExt };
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

function findModuleByName(node, nameLower) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findModuleByName(item, nameLower);
      if (hit) return hit;
    }
    return null;
  }
  const n = String(node.name || node.id || node.type || "").toLowerCase();
  if (n === nameLower) return node;
  for (const key of ["modules", "children", "items", "state"]) {
    if (node[key]) {
      const hit = findModuleByName(node[key], nameLower);
      if (hit) return hit;
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.toLowerCase() === nameLower && v && typeof v === "object") return v;
  }
  return null;
}

function readControlValue(mod, controlName) {
  if (!mod || typeof mod !== "object") return undefined;
  if (controlName in mod && typeof mod[controlName] !== "object") return mod[controlName];
  if (mod.values && controlName in mod.values) return mod.values[controlName];
  if (Array.isArray(mod.controls)) {
    const c = mod.controls.find((x) => String(x?.name || "").toLowerCase() === controlName.toLowerCase());
    if (c) return c.value ?? c.label;
  }
  return undefined;
}

/**
 * Extract MoonLight v7.1 wall dimensions, shape, orientation, and HUB75 status from
 * `/api/state` or `/api/modules/Layouts` JSON.
 */
export function parseBoardState(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object") throw new Error("Expected a JSON object from /api/state");

  const layoutsMod = findModuleByName(data, "layouts") || (data.status && /lights/i.test(data.status) ? data : null);
  const hub75Mod = findModuleByName(data, "hub75") || findModuleByName(data, "hub75driver");
  const fsMod = findModuleByName(data, "filesystem") || findModuleByName(data, "file manager");

  let width = null;
  let height = null;
  let depth = 1;
  let lights = null;
  const statusStr = String(layoutsMod?.status || "");
  const match = statusStr.match(/(\d+)\s+lights\s*[·•-]\s*(\d+)\s*[×x]\s*(\d+)(?:\s*[×x]\s*(\d+))?/i);
  if (match) {
    lights = Number(match[1]);
    width = Number(match[2]);
    height = Number(match[3]);
    depth = match[4] ? Number(match[4]) : 1;
  }

  const rotate = normalizeRotate(readControlValue(layoutsMod, "rotate") ?? 0);
  const mirror = normalizeMirror(readControlValue(layoutsMod, "mirror") ?? "none");
  const shape = normalizeShape(readControlValue(layoutsMod, "shape") ?? "rectangle");
  const hub75Status = hub75Mod?.status ? String(hub75Mod.status) : null;

  let freeFsBytes = null;
  let totalFsBytes = null;
  let usedFsBytes = null;
  const flashCtrl = Array.isArray(fsMod?.controls)
    ? fsMod.controls.find((c) => String(c?.name || "").toLowerCase() === "flash")
    : null;
  if (flashCtrl && Number(flashCtrl.total) > 0) {
    totalFsBytes = Number(flashCtrl.total);
    usedFsBytes = Math.max(0, Number(flashCtrl.value) || 0);
    freeFsBytes = Math.max(0, totalFsBytes - usedFsBytes);
  } else {
    const freeRaw = readControlValue(fsMod, "freeBytes") ?? readControlValue(fsMod, "free");
    if (typeof freeRaw === "number" && freeRaw > 0) freeFsBytes = freeRaw;
  }

  return {
    width,
    height,
    depth,
    lights,
    rotate,
    mirror,
    shape,
    layoutsStatus: statusStr || null,
    hub75Status,
    freeFsBytes,
    totalFsBytes,
    usedFsBytes,
  };
}

export async function pingMoonLightBoard(rawHost) {
  const base = normalizeBoardBase(rawHost);
  if (isMixedContentBlocked(base)) {
    throw new Error("Blocked by HTTPS mixed-content policy — open this app locally over HTTP, or paste /api/state JSON below.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base}/api/state`, { signal: controller.signal });
    if (!res.ok) throw new Error(`Board responded HTTP ${res.status}`);
    const data = await res.json().catch(() => null);
    const board = data ? parseBoardState(data) : null;
    return { ok: true, base, data, board };
  } finally {
    clearTimeout(timer);
  }
}

async function uploadRawBytes({ rawHost, folder, fullPath, bytes, onProgress }) {
  const base = normalizeBoardBase(rawHost);
  if (isMixedContentBlocked(base)) {
    throw new Error("Browsers block HTTPS → HTTP LAN uploads. Open index.html locally (http://localhost) or copy the curl command below.");
  }

  try {
    await fetch(`${base}/api/dir?path=${encodeURIComponent(folder)}`, { method: "POST" });
  } catch {
    // Non-fatal; board may already have the directory
  }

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

export async function uploadToMoonLight({ rawHost, storage, extension, filename, bytes, onProgress }) {
  const { folder, fullPath } = buildTargetPath(storage, extension, filename);
  return uploadRawBytes({ rawHost, folder, fullPath, bytes, onProgress });
}

export async function uploadMllToMoonLight({ rawHost, filename, source, onProgress }) {
  const { folder, fullPath } = buildMllTargetPath(filename);
  const bytes = new TextEncoder().encode(source);
  return uploadRawBytes({ rawHost, folder, fullPath, bytes, onProgress });
}
