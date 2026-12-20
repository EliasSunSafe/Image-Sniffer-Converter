"use strict";

/* 图片嗅探器 - 弹出面板 */

const $ = (id) => document.getElementById(id);

const SOURCE_LABELS = {
  "img": "img 标签",
  "img-lazy": "懒加载",
  "srcset": "srcset",
  "picture": "picture",
  "css-bg": "CSS 背景",
  "poster": "视频封面",
  "meta": "元数据",
  "icon": "站点图标",
  "link": "图片链接",
  "inline-svg": "内联 SVG",
  "canvas": "Canvas",
  "network": "网络嗅探",
  "object": "嵌入对象",
  "probe": "探测"
};

let currentTabId = null;
let images = [];
let selected = new Set();
let activeChips = new Set();
let caps = { webpEncode: false };

/* ---------- 工具 ---------- */

function extKey(im) {
  return im.ext || "其他";
}

function sourceLabel(s) {
  if (!s) return "未知来源";
  return s.split(",").map((t) => SOURCE_LABELS[t.trim()] || t.trim()).join("+");
}

function fmtSize(n) {
  if (!n || n <= 0) return "";
  if (n < 1024) return n + "B";
  if (n < 1048576) return (n / 1024).toFixed(1) + "KB";
  return (n / 1048576).toFixed(2) + "MB";
}

function shorten(s, n) {
  s = String(s || "");
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function baseNameOf(url) {
  try {
    const u = new URL(url);
    const base = decodeURIComponent(u.pathname.split("/").pop() || "");
    return base || u.hostname;
  } catch (e) {
    return url.slice(0, 48);
  }
}

let dataIdx = 0;

function prepareImages(list) {
  dataIdx = 0;
  for (const im of list) {
    if (/^data:/i.test(im.url)) {
      dataIdx++;
      im.name = im.ext === "svg" ? `inline-svg-${dataIdx}.svg` : `data-image-${dataIdx}.${im.ext || "png"}`;
    } else if (/^blob:/i.test(im.url)) {
      dataIdx++;
      im.name = `page-blob-${dataIdx}`;
    } else {
      im.name = baseNameOf(im.url);
    }
    im.area = (im.width || 0) * (im.height || 0);
  }
  list.sort((a, b) => (b.area || 0) - (a.area || 0) || String(a.name).localeCompare(String(b.name)));
}

/* ---------- 进度 / 错误 ---------- */

let progressTimer = null;

function setProgress(text, transient = false) {
  $("progress").classList.remove("hidden");
  $("progressText").textContent = text;
  if (progressTimer) clearTimeout(progressTimer);
  if (transient) {
    progressTimer = setTimeout(() => $("progress").classList.add("hidden"), 5000);
  }
}

function showErrors(fails) {
  const list = $("errorList");
  list.innerHTML = "";
  for (const f of fails.slice(0, 20)) {
    const item = document.createElement("div");
    item.className = "errorItem";
    const u = document.createElement("div");
    u.className = "errorUrl";
    u.textContent = shorten(f.url, 90);
    u.title = f.url || "";
    const m = document.createElement("div");
    m.className = "errorMsg";
    m.textContent = f.error || "未知错误";
    item.appendChild(u);
    item.appendChild(m);
    list.appendChild(item);
  }
  if (fails.length > 20) {
    const more = document.createElement("div");
    more.className = "errorItem muted";
    more.textContent = `……另有 ${fails.length - 20} 条失败未显示`;
    list.appendChild(more);
  }
  $("errorModal").classList.remove("hidden");
}

/* ---------- 列表渲染 ---------- */

function filteredImages() {
  const q = $("searchInput").value.trim().toLowerCase();
  const minW = parseInt($("minW").value, 10) || 0;
  const minH = parseInt($("minH").value, 10) || 0;
  const hideTiny = $("hideTiny").checked;
  return images.filter((im) => {
    if (activeChips.size && !activeChips.has(extKey(im))) return false;
    if (minW && (!im.width || im.width < minW)) return false;
    if (minH && (!im.height || im.height < minH)) return false;
    if (hideTiny && im.width && im.width < 40) return false;
    if (q) {
      const hay = (im.url + " " + (im.name || "") + " " + (im.alt || "")).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function smallBtn(text, title, onClick) {
  const b = document.createElement("button");
  b.className = "miniBtn";
  b.textContent = text;
  b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

function makeRow(im) {
  const row = document.createElement("div");
  row.className = "row";

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sel";
  cb.checked = selected.has(im.url);
  cb.addEventListener("change", () => {
    if (cb.checked) selected.add(im.url);
    else selected.delete(im.url);
    updateSelInfo();
  });

  const thumb = document.createElement("img");
  thumb.className = "thumb";
  thumb.loading = "lazy";
  thumb.src = im.url;
  thumb.addEventListener("error", () => thumb.classList.add("broken"));

  const meta = document.createElement("div");
  meta.className = "meta";
  if (im.alt) {
    const altEl = document.createElement("div");
    altEl.className = "alt";
    altEl.textContent = im.alt;
    meta.appendChild(altEl);
  }
  const nameEl = document.createElement("div");
  nameEl.className = "name";
  nameEl.textContent = im.name || im.url;
  nameEl.title = im.url;
  const subEl = document.createElement("div");
  subEl.className = "sub";
  const dims = im.width && im.height ? `${im.width}×${im.height}` : "尺寸未知";
  const sizeTxt = im.size ? " · " + fmtSize(im.size) : "";
  subEl.textContent = `${dims} · ${extKey(im).toUpperCase()}${sizeTxt} · ${sourceLabel(im.source)}`;
  meta.appendChild(nameEl);
  meta.appendChild(subEl);

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.appendChild(smallBtn("原图", "立即下载原图", () => quickDownload(im)));
  actions.appendChild(smallBtn("转换", "按当前面板设置转换并下载", () => quickConvert(im)));

  row.appendChild(cb);
  row.appendChild(thumb);
  row.appendChild(meta);
  row.appendChild(actions);
  return row;
}

function renderList() {
  const listEl = $("list");
  listEl.innerHTML = "";
  const rows = filteredImages();
  const cap = 1200;
  for (const im of rows.slice(0, cap)) listEl.appendChild(makeRow(im));
  if (rows.length > cap) {
    const note = document.createElement("div");
    note.className = "truncNote";
    note.textContent = `结果较多，仅显示前 ${cap} 项（共 ${rows.length} 项），请用筛选缩小范围`;
    listEl.appendChild(note);
  }
  $("countText").textContent = `共 ${images.length} 项 · 当前显示 ${rows.length} 项`;
  updateSelInfo();
}

function updateSelInfo() {
  $("selInfo").textContent = `已选 ${selected.size}`;
}

/* ---------- 格式筛选 chips ---------- */

function renderChips() {
  const counts = new Map();
  for (const im of images) {
    const k = extKey(im);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const chipsEl = $("formatChips");
  chipsEl.innerHTML = "";

  const all = document.createElement("button");
  all.className = "chip" + (activeChips.size === 0 ? " active" : "");
  all.textContent = `全部 ${images.length}`;
  all.addEventListener("click", () => {
    activeChips.clear();
    renderChips();
    renderList();
  });
  chipsEl.appendChild(all);

  const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 14);
  for (const [k, c] of entries) {
    const b = document.createElement("button");
    b.className = "chip" + (activeChips.has(k) ? " active" : "");
    b.textContent = `${k.toUpperCase()} ${c}`;
    b.addEventListener("click", () => {
      if (activeChips.has(k)) activeChips.delete(k);
      else activeChips.add(k);
      renderChips();
      renderList();
    });
    chipsEl.appendChild(b);
  }
}

/* ---------- 下载 ---------- */

function currentConvertOverrides() {
  const scaleMode = $("scaleSel").value;
  const scaleVal = parseInt($("scaleVal").value, 10) || (scaleMode === "maxWidth" ? 1920 : 100);
  return {
    format: $("formatSel").value,
    quality: Math.min(1, Math.max(0.1, (parseInt($("quality").value, 10) || 92) / 100)),
    scaleMode,
    scalePercent: scaleVal,
    maxWidth: scaleVal
  };
}

function itemOf(im) {
  return {
    url: im.url,
    width: im.width || 0,
    height: im.height || 0,
    ext: im.ext || "",
    filename: /^(data|blob):/i.test(im.url) ? (im.name || "") : ""
  };
}

async function sendDownload(items, mode, overridesExtra) {
  if (!items.length) {
    setProgress("没有可下载的项目", true);
    return;
  }
  setProgress(`开始处理 ${items.length} 项…`);
  const msg = mode === "convert"
    ? { type: "convertBatch", tabId: currentTabId, items, overrides: { ...currentConvertOverrides(), ...(overridesExtra || {}) } }
    : { type: "downloadOriginal", tabId: currentTabId, items };
  let res = null;
  try {
    res = await browser.runtime.sendMessage(msg);
  } catch (e) {
    showErrors([{ url: "", error: String((e && e.message) || e) }]);
    setProgress("下载请求失败", true);
    return;
  }
  const results = (res && res.results) || [];
  const fails = results.filter((r) => !r.ok);
  const okCount = results.length - fails.length;
  setProgress(
    `完成 ${okCount}/${results.length}${fails.length ? "，失败 " + fails.length : ""}（保存在浏览器下载目录）`,
    true
  );
  if (fails.length) showErrors(fails);
}

async function doDownload() {
  const items = images.filter((im) => selected.has(im.url)).map(itemOf);
  if (!items.length) {
    setProgress("请先勾选要下载的图片", true);
    return;
  }
  const mode = $("formatSel").value === "original" ? "original" : "convert";
  await sendDownload(items, mode);
}

function quickDownload(im) {
  sendDownload([itemOf(im)], "original");
}

function quickConvert(im) {
  const extra = $("formatSel").value === "original" ? { format: "png" } : {};
  sendDownload([itemOf(im)], "convert", extra);
}

/* ---------- 面板状态 ---------- */

function updateConvVisibility() {
  const fmt = $("formatSel").value;
  $("qualityWrap").classList.toggle("hidden", !(fmt === "jpeg" || fmt === "webp"));
  const sm = $("scaleSel").value;
  $("scaleWrap").classList.toggle("hidden", sm === "none");
  $("scaleHint").textContent = sm === "maxWidth" ? "px" : "%";
}

async function loadSettingsIntoUI() {
  try {
    const s = await browser.storage.local.get({
      jpegQuality: 0.92,
      scaleMode: "none",
      scalePercent: 100,
      maxWidth: 1920
    });
    $("quality").value = Math.round((s.jpegQuality || 0.92) * 100);
    $("qualityVal").textContent = $("quality").value;
    $("scaleSel").value = s.scaleMode || "none";
    $("scaleVal").value = s.scaleMode === "maxWidth" ? (s.maxWidth || 1920) : (s.scalePercent || 100);
  } catch (e) { /* 忽略 */ }
  updateConvVisibility();
}

/* ---------- 扫描 ---------- */

async function rescan() {
  $("statusText").textContent = "扫描中…（复杂页面可能需要几秒）";
  $("list").innerHTML = "";
  $("countText").textContent = "";
  images = [];
  selected.clear();
  activeChips.clear();
  updateSelInfo();

  let res = null;
  let netErr = null;
  try {
    res = await browser.runtime.sendMessage({ type: "scanTab", tabId: currentTabId });
  } catch (e) {
    netErr = String((e && e.message) || e);
  }
  images = (res && res.images) || [];
  const err = (res && res.err) || netErr;
  prepareImages(images);
  renderChips();
  renderList();
  if (err) {
    $("statusText").textContent = "扫描受限：" + err;
  } else {
    $("statusText").textContent = images.length
      ? `发现 ${images.length} 张图片`
      : "未发现图片（试试重新扫描或更换页面）";
  }
}

/* ---------- 初始化 ---------- */

async function init() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  currentTabId = tab ? tab.id : null;
  $("tabTitle").textContent = tab && tab.title ? tab.title : "未知页面";

  try {
    caps = (await browser.runtime.sendMessage({ type: "getCapabilities" })) || caps;
  } catch (e) { /* 忽略 */ }
  if (!caps.webpEncode) {
    const opt = $("formatSel").querySelector('option[value="webp"]');
    if (opt) {
      opt.disabled = true;
      opt.textContent = "WebP（此 Firefox 不支持导出）";
    }
  }

  await loadSettingsIntoUI();

  $("rescanBtn").addEventListener("click", rescan);
  $("optionsBtn").addEventListener("click", () => browser.runtime.openOptionsPage());
  $("downloadBtn").addEventListener("click", doDownload);

  $("selectAllBtn").addEventListener("click", () => {
    for (const im of filteredImages()) selected.add(im.url);
    renderList();
  });
  $("clearSelBtn").addEventListener("click", () => {
    selected.clear();
    renderList();
  });
  $("invertSelBtn").addEventListener("click", () => {
    const urls = new Set(filteredImages().map((im) => im.url));
    for (const u of urls) {
      if (selected.has(u)) selected.delete(u);
      else selected.add(u);
    }
    renderList();
  });

  $("searchInput").addEventListener("input", renderList);
  $("minW").addEventListener("change", renderList);
  $("minH").addEventListener("change", renderList);
  $("hideTiny").addEventListener("change", renderList);
  $("formatSel").addEventListener("change", updateConvVisibility);
  $("scaleSel").addEventListener("change", updateConvVisibility);
  $("quality").addEventListener("input", () => {
    $("qualityVal").textContent = $("quality").value;
  });
  $("errorClose").addEventListener("click", () => $("errorModal").classList.add("hidden"));

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "downloadProgress" && msg.total > 0) {
      setProgress(`处理中 ${msg.done}/${msg.total}…`);
    }
  });

  rescan();
}

init();
