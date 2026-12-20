"use strict";

/*
 * 图片嗅探器（Image Sniffer & Converter）- background script (Firefox MV2)
 * 职责：
 *   1) 网络层图片嗅探（webRequest，捕获 XHR/fetch 返回的图片与真实 Content-Type/大小）
 *   2) 聚合各 iframe 内容脚本的 DOM 扫描结果
 *   3) 格式转换管线（fetch -> 解码 -> Canvas 重编码 PNG/JPEG/WebP）
 *   4) 批量下载（子文件夹 + 文件名模板 + uniquify）
 *   5) 图片右键菜单
 */

/* ==================== 默认设置 ==================== */

const DEFAULTS = {
  subfolder: "ImageSniffer",
  filenameTemplate: "{index}_{name}",
  jpegQuality: 0.92,
  webpQuality: 0.9,
  jpegBackground: "#ffffff",
  scaleMode: "none", // none | percent | maxWidth
  scalePercent: 100,
  maxWidth: 1920,
  sniffNetwork: true
};

let settings = { ...DEFAULTS };

async function loadSettings() {
  try {
    const stored = await browser.storage.local.get(DEFAULTS);
    settings = { ...DEFAULTS, ...stored };
  } catch (e) { /* 出错时沿用默认值 */ }
}

loadSettings();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local") loadSettings();
});

/* ==================== WebP 导出能力检测 ====================
 * Firefox 的 canvas.toBlob 长期不支持 image/webp（调用会静默回退为 PNG），
 * 因此用 blob.type 判定真实能力，供弹出面板与右键菜单引用。
 */
const webpDetectPromise = (async () => {
  try {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    const blob = await new Promise((resolve, reject) => {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob 失败"))), "image/webp", 0.8);
    });
    return !!(blob && blob.type === "image/webp");
  } catch (e) {
    return false;
  }
})();

/* ==================== 网络层嗅探 ==================== */

const netImages = new Map(); // tabId -> Map(url -> {url, contentType, size, time})
const scanState = new Map(); // tabId -> { images: Map(url->info), lastActivity }

function isImageUrl(url, contentType) {
  if (contentType && /^image\//i.test(contentType)) return true;
  if (!contentType) return /\.(jpe?g|png|gif|webp|avif|svg|bmp|ico|tiff?)(?=$|[?#])/i.test(url);
  return false;
}

try {
  browser.webRequest.onCompleted.addListener(
    (details) => {
      if (!settings.sniffNetwork || details.tabId < 0) return;
      let contentType = "";
      let size = null;
      for (const h of details.responseHeaders || []) {
        const n = h.name.toLowerCase();
        if (n === "content-type") contentType = (h.value || "").split(";")[0].trim();
        else if (n === "content-length") size = parseInt(h.value, 10) || null;
      }
      if (!isImageUrl(details.url, contentType)) return;
      let m = netImages.get(details.tabId);
      if (!m) {
        m = new Map();
        netImages.set(details.tabId, m);
      }
      m.set(details.url, { url: details.url, contentType, size, time: Date.now() });
      if (m.size > 800) {
        const oldest = [...m.entries()].sort((a, b) => a[1].time - b[1].time).slice(0, 100);
        for (const [u] of oldest) m.delete(u);
      }
    },
    { urls: ["<all_urls>"], types: ["image", "imageset", "xmlhttprequest", "object", "media"] },
    ["responseHeaders"]
  );

} catch (e) {
  console.warn("webRequest onCompleted 嗅探初始化失败:", e);
}

// 注意：Firefox 的 webRequest 没有 onBeforeNavigate 事件（那是 webNavigation 的 API）。
// 这里用 onBeforeRequest 捕获主框架导航，清理对应标签页的嗅探缓存与扫描状态。
try {
  browser.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (details.frameId === 0 && details.tabId >= 0) {
        netImages.delete(details.tabId);
        scanState.delete(details.tabId);
      }
    },
    { urls: ["<all_urls>"], types: ["main_frame"] }
  );
} catch (e) {
  console.warn("webRequest onBeforeRequest 初始化失败:", e);
}

browser.tabs.onRemoved.addListener((tabId) => {
  netImages.delete(tabId);
  scanState.delete(tabId);
});

/* ==================== DOM 扫描聚合 ==================== */

function freshScanState() {
  return { images: new Map(), lastActivity: Date.now() };
}

function mergeScanImages(tabId, images) {
  const st = scanState.get(tabId);
  if (!st || !Array.isArray(images)) return;
  st.lastActivity = Date.now();
  for (const im of images) {
    if (!im || !im.url) continue;
    const prev = st.images.get(im.url);
    if (!prev) {
      st.images.set(im.url, { ...im });
      continue;
    }
    if (im.source && !(prev.source || "").includes(im.source)) {
      prev.source = prev.source ? prev.source + "," + im.source : im.source;
    }
    if (!prev.width && im.width) prev.width = im.width;
    if (!prev.height && im.height) prev.height = im.height;
    if (!prev.alt && im.alt) prev.alt = im.alt;
    if (!prev.ext && im.ext) prev.ext = im.ext;
    if (!prev.size && im.size) prev.size = im.size;
    if (!prev.contentType && im.contentType) prev.contentType = im.contentType;
  }
}

function waitForScanStable(tabId, maxMs = 3000, stableMs = 600) {
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const st = scanState.get(tabId);
      const idle = !st || Date.now() - st.lastActivity > stableMs;
      if (idle || Date.now() - start > maxMs) {
        clearInterval(timer);
        resolve();
      }
    }, 120);
  });
}

function friendlyScanError(e) {
  const msg = String((e && e.message) || e || "");
  if (/establish connection|Receiving end does not exist|could not be established|Missing host permission/i.test(msg)) {
    return "无法连接页面脚本：请刷新页面后重试（浏览器内部页面/受限站点不支持扫描）";
  }
  return msg || "未知错误";
}

async function handleScanTab(tabId) {
  scanState.set(tabId, freshScanState());
  let err = null;
  try {
    await browser.tabs.sendMessage(tabId, { type: "scan", maxProbe: 250 });
  } catch (e1) {
    // 对扩展安装前就已打开的页面，动态注入内容脚本后重试
    try {
      await browser.tabs.executeScript(tabId, {
        file: "content/content.js",
        allFrames: true,
        runAt: "document_idle"
      });
      await browser.tabs.sendMessage(tabId, { type: "scan", maxProbe: 250 });
    } catch (e2) {
      err = friendlyScanError(e2);
    }
  }

  if (!err) {
    await waitForScanStable(tabId);
    // 对“网络层发现但 DOM 中没有”的图片，让页面脚本补测尺寸
    const st = scanState.get(tabId);
    const net = netImages.get(tabId);
    if (st && net && net.size) {
      const missing = [...net.keys()].filter((u) => !st.images.has(u)).slice(0, 150);
      if (missing.length) {
        try {
          await browser.tabs.sendMessage(tabId, { type: "probe", urls: missing });
        } catch (e) { /* 忽略 */ }
        await waitForScanStable(tabId, 2500, 500);
      }
    }
  }

  const st = scanState.get(tabId);
  const net = netImages.get(tabId);
  const images = [];
  if (st) {
    for (const im of st.images.values()) {
      const n = net && net.get(im.url);
      if (n) {
        if (!im.size && n.size) im.size = n.size;
        if (!im.contentType && n.contentType) im.contentType = n.contentType;
      }
      images.push(im);
    }
  }
  return { images, err };
}

/* ==================== 通用工具 ==================== */

function notify(msg) {
  try {
    const p = browser.runtime.sendMessage(msg);
    if (p && p.catch) p.catch(() => { /* 弹窗可能已关闭 */ });
  } catch (e) { /* 忽略 */ }
}

async function getTabTitle(tabId) {
  try {
    const t = await browser.tabs.get(tabId);
    return (t && t.title) || "";
  } catch (e) {
    return "";
  }
}

function sanitizeFilename(name, maxLen = 120) {
  let s = String(name || "").trim();
  s = s.replace(/[\\/:*?"<>|\u0000-\u001F]/g, "_");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/^\.+/, "");
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return s;
}

function filenameFromUrl(url) {
  try {
    if (/^data:/i.test(url)) return "";
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split("/").pop() || "") || "";
  } catch (e) {
    return "";
  }
}

function extFromUrl(url) {
  const m = /\.([a-z0-9]{1,8})(?=$|[?#])/i.exec(url || "");
  return m ? m[1].toLowerCase() : "";
}

function extFromMime(mime) {
  const m = /^image\/([a-z0-9.+-]+)/i.exec(mime || "");
  if (!m) return "";
  const t = m[1].toLowerCase();
  if (t === "jpeg") return "jpg";
  if (t === "svg+xml") return "svg";
  if (t === "x-icon" || t === "vnd.microsoft.icon") return "ico";
  return t.replace("+xml", "");
}

function applyTemplate(template, ctx) {
  return String(template || "{index}_{name}")
    .replaceAll("{index}", String(ctx.index))
    .replaceAll("{name}", ctx.name || "")
    .replaceAll("{ext}", ctx.ext || "")
    .replaceAll("{w}", String(ctx.w || 0))
    .replaceAll("{h}", String(ctx.h || 0))
    .replaceAll("{title}", sanitizeFilename(ctx.title || "page", 60))
    .replaceAll("{date}", ctx.date || "");
}

/* ==================== 图片解码 / 类型嗅探 ==================== */

function sniffImageType(blob) {
  return new Promise((resolve) => {
    const fallback = { mime: "", ext: "" };
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const bytes = new Uint8Array(reader.result || new ArrayBuffer(0));
        const ascii = (start, len) => {
          let s = "";
          const end = Math.min(bytes.length, start + len);
          for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
          return s;
        };
        let mime = "";
        let ext = "";
        if (bytes[0] === 0x89 && ascii(1, 3) === "PNG") { mime = "image/png"; ext = "png"; }
        else if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) { mime = "image/jpeg"; ext = "jpg"; }
        else if (ascii(0, 3) === "GIF") { mime = "image/gif"; ext = "gif"; }
        else if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") { mime = "image/webp"; ext = "webp"; }
        else if (ascii(4, 4) === "ftyp" && /^(avif|avis|mif1)/.test(ascii(8, 4))) { mime = "image/avif"; ext = "avif"; }
        else if (bytes[0] === 0x42 && bytes[1] === 0x4D) { mime = "image/bmp"; ext = "bmp"; }
        else if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) { mime = "image/x-icon"; ext = "ico"; }
        else if (/^\s*(<\?xml|<svg|<!DOCTYPE)/i.test(ascii(0, 32))) { mime = "image/svg+xml"; ext = "svg"; }
        resolve({ mime, ext });
      };
      reader.onerror = () => resolve(fallback);
      reader.readAsArrayBuffer(blob.slice(0, 64));
    } catch (e) {
      resolve(fallback);
    }
  });
}

function loadImageElement(objectUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片解码失败（浏览器不支持的编码，如 HEIC/TIFF）"));
    img.src = objectUrl;
  });
}

async function svgIntrinsicSize(blob, imgEl) {
  let w = 0;
  let h = 0;
  try {
    const text = await blob.text();
    const vb = /viewBox\s*=\s*["']\s*([\d.eE+-]+)[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)/i.exec(text);
    if (vb) {
      w = Math.round(parseFloat(vb[3]));
      h = Math.round(parseFloat(vb[4]));
    }
    if (!w || !h) {
      const wm = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(text);
      const hm = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(text);
      if (wm) w = Math.round(parseFloat(wm[1]));
      if (hm) h = Math.round(parseFloat(hm[1]));
    }
  } catch (e) { /* 忽略 */ }
  if (!w || !h) {
    w = imgEl.naturalWidth || w;
    h = imgEl.naturalHeight || h;
  }
  if (!w || !h) {
    w = 1024;
    h = 1024;
  }
  return { width: w, height: h };
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("编码失败: " + type))),
      type,
      quality
    );
  });
}

/* ==================== 格式转换 ==================== */

async function convertBlob(rawBlob, opts) {
  const format = ["png", "jpeg", "webp"].includes(opts.format) ? opts.format : "png";
  const sn = await sniffImageType(rawBlob);
  const isSvg = sn.ext === "svg" || /^image\/svg/i.test(sn.mime);

  const objUrl = URL.createObjectURL(rawBlob);
  try {
    const img = await loadImageElement(objUrl);
    let srcW = 0;
    let srcH = 0;
    if (isSvg) {
      const dims = await svgIntrinsicSize(rawBlob, img);
      srcW = dims.width;
      srcH = dims.height;
    } else {
      srcW = img.naturalWidth || 0;
      srcH = img.naturalHeight || 0;
    }
    if (!srcW || !srcH) {
      throw new Error("无法确定图片尺寸（可能是不支持的格式，如 HEIC/TIFF）");
    }

    // 计算目标尺寸
    let tw = srcW;
    let th = srcH;
    if (opts.scaleMode === "percent") {
      const p = Math.min(500, Math.max(5, Number(opts.scalePercent) || 100)) / 100;
      tw = Math.round(srcW * p);
      th = Math.round(srcH * p);
    } else if (opts.scaleMode === "maxWidth" && srcW > (Number(opts.maxWidth) || 0)) {
      const r = (Number(opts.maxWidth) || 1920) / srcW;
      tw = Math.round(srcW * r);
      th = Math.round(srcH * r);
    }
    const MAX_SIDE = 32767;
    const MAX_PIXELS = 40 * 1024 * 1024;
    tw = Math.max(1, Math.min(tw, MAX_SIDE));
    th = Math.max(1, Math.min(th, MAX_SIDE));
    if (tw * th > MAX_PIXELS) {
      const r = Math.sqrt(MAX_PIXELS / (tw * th));
      tw = Math.max(1, Math.floor(tw * r));
      th = Math.max(1, Math.floor(th * r));
    }

    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D 上下文不可用");
    if (format === "jpeg") {
      // JPEG 无透明通道，按设置填充背景色
      ctx.fillStyle = opts.jpegBackground || "#ffffff";
      ctx.fillRect(0, 0, tw, th);
    }
    ctx.imageSmoothingEnabled = true;
    try { ctx.imageSmoothingQuality = "high"; } catch (e) { /* 忽略 */ }
    ctx.drawImage(img, 0, 0, tw, th);

    const outBlob = await canvasToBlob(
      canvas,
      "image/" + format,
      format === "png" ? undefined : Number(opts.quality)
    );
    return {
      blob: outBlob,
      width: tw,
      height: th,
      sourceMime: sn.mime,
      sourceExt: sn.ext || "",
      targetExt: extFromMime(outBlob.type) || (format === "jpeg" ? "jpg" : format)
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

/* ==================== 资源抓取 ==================== */

async function urlToBlob(url, tabId) {
  if (!url) throw new Error("空 URL");
  if (/^https?:/i.test(url)) {
    const resp = await fetch(url, { credentials: "include" });
    if (!resp.ok) throw new Error("HTTP " + resp.status + "（可能开启了防盗链）");
    return resp.blob();
  }
  if (/^data:/i.test(url)) {
    const resp = await fetch(url);
    return resp.blob();
  }
  if (/^blob:/i.test(url)) {
    // blob: URL 属于页面源，需由内容脚本读取并转为 data URL
    if (typeof tabId !== "number" || tabId < 0) {
      throw new Error("无法定位页面以下载 blob 资源");
    }
    const res = await browser.tabs.sendMessage(tabId, { type: "fetchAsDataURL", url });
    if (!res || !res.ok) throw new Error((res && res.error) || "无法读取页面内 blob 资源");
    const resp = await fetch(res.dataUrl);
    return resp.blob();
  }
  throw new Error("不支持的 URL 协议");
}

/* ==================== 下载 ==================== */

function waitDownloadComplete(id, timeoutMs = 180000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      try { browser.downloads.onChanged.removeListener(listener); } catch (e) { /* 忽略 */ }
      clearTimeout(timer);
      resolve(state);
    };
    const listener = (delta) => {
      if (delta.id !== id) return;
      if (delta.state && (delta.state.current === "complete" || delta.state.current === "interrupted")) {
        finish(delta.state.current);
      }
    };
    const timer = setTimeout(() => finish("timeout"), timeoutMs);
    browser.downloads.onChanged.addListener(listener);
  });
}

async function downloadBlob(blob, filename) {
  const objUrl = URL.createObjectURL(blob);
  try {
    const id = await browser.downloads.download({
      url: objUrl,
      filename,
      conflictAction: "uniquify",
      saveAs: false
    });
    // 下载完成后再释放 blob URL
    waitDownloadComplete(id)
      .then(() => URL.revokeObjectURL(objUrl))
      .catch(() => URL.revokeObjectURL(objUrl));
    return id;
  } catch (e) {
    URL.revokeObjectURL(objUrl);
    throw e;
  }
}

async function handleDownload(msg) {
  const s = { ...settings, ...(msg.overrides || {}) };
  const tabId = msg.tabId;
  const items = Array.isArray(msg.items) ? msg.items : [];
  const title = await getTabTitle(tabId);
  const date = new Date().toISOString().slice(0, 10);
  const folder = (s.subfolder || "").split("/").map((p) => p.trim()).filter(Boolean).join("/");
  const results = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    notify({ type: "downloadProgress", done: i, total: items.length });
    try {
      let blob;
      let sourceExt = String(it.ext || extFromUrl(it.url) || "").toLowerCase();
      let targetExt;
      let w = 0;
      let h = 0;

      if (msg.mode === "convert") {
        const raw = await urlToBlob(it.url, tabId);
        const conv = await convertBlob(raw, s);
        blob = conv.blob;
        sourceExt = conv.sourceExt || sourceExt;
        targetExt = conv.targetExt || (s.format === "jpeg" ? "jpg" : s.format);
        w = conv.width;
        h = conv.height;
      } else {
        blob = await urlToBlob(it.url, tabId);
        if (!sourceExt) {
          const sn = await sniffImageType(blob);
          sourceExt = sn.ext || "jpg";
        }
        targetExt = sourceExt;
        w = Number(it.width) || 0;
        h = Number(it.height) || 0;
      }

      // 组装文件名
      let nameNoExt = String(it.filename || filenameFromUrl(it.url) || "")
        .replace(/\.[a-z0-9]{1,8}$/i, "")
        .trim();
      if (!nameNoExt) nameNoExt = sourceExt === "svg" ? "vector" : "image";
      const ctx = {
        index: i + 1,
        name: sanitizeFilename(nameNoExt, 80),
        ext: targetExt,
        w,
        h,
        title,
        date
      };
      const parts = applyTemplate(s.filenameTemplate, ctx)
        .split("/")
        .map((p) => sanitizeFilename(p, 120))
        .filter(Boolean);
      if (!parts.length) parts.push("image");
      let fname = parts.join("/") + "." + targetExt;
      if (folder) fname = folder + "/" + fname;

      const dlId = await downloadBlob(blob, fname);
      results.push({ url: it.url, ok: true, file: fname, id: dlId, ext: targetExt, w, h });
    } catch (e) {
      results.push({ url: it.url || "", ok: false, error: String((e && e.message) || e) });
    }
  }
  notify({ type: "downloadProgress", done: items.length, total: items.length });
  return { results };
}

/* ==================== 右键菜单 ==================== */

async function setupMenus() {
  const webp = await webpDetectPromise;
  try {
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({ id: "is-download", title: "图片嗅探器：下载原图", contexts: ["image"] });
    browser.contextMenus.create({ id: "is-convert-png", title: "图片嗅探器：转换并下载 → PNG", contexts: ["image"] });
    browser.contextMenus.create({ id: "is-convert-jpeg", title: "图片嗅探器：转换并下载 → JPEG", contexts: ["image"] });
    if (webp) {
      browser.contextMenus.create({ id: "is-convert-webp", title: "图片嗅探器：转换并下载 → WebP", contexts: ["image"] });
    }
  } catch (e) {
    console.warn("右键菜单创建失败:", e);
  }
}

setupMenus();
browser.runtime.onInstalled.addListener(() => setupMenus());

browser.contextMenus.onClicked.addListener((info, tab) => {
  if (!info.srcUrl || !tab || typeof tab.id !== "number") return;
  const item = { url: info.srcUrl, filename: filenameFromUrl(info.srcUrl) };
  if (info.menuItemId === "is-download") {
    handleDownload({ tabId: tab.id, mode: "original", items: [item] });
    return;
  }
  const m = /^is-convert-(\w+)$/.exec(String(info.menuItemId));
  if (m) {
    handleDownload({ tabId: tab.id, mode: "convert", items: [item], overrides: { format: m[1] } });
  }
});

/* ==================== 消息路由 ==================== */

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== "object") return undefined;
  switch (msg.type) {
    case "scanResults":
      if (sender && sender.tab && sender.tab.id >= 0) mergeScanImages(sender.tab.id, msg.images);
      return undefined;
    case "scanTab":
      return handleScanTab(msg.tabId);
    case "getCapabilities":
      return webpDetectPromise.then((webpEncode) => ({ webpEncode }));
    case "downloadOriginal":
      return handleDownload({ tabId: msg.tabId, mode: "original", items: msg.items });
    case "convertBatch":
      return handleDownload({ tabId: msg.tabId, mode: "convert", items: msg.items, overrides: msg.overrides });
    default:
      return undefined;
  }
});
