"use strict";

/*
 * 图片嗅探器 - content script（所有框架注入）
 * 扫描当前文档中的图片资源：
 *   img(currentSrc/srcset/懒加载属性)、picture>source、CSS 背景图、video poster、
 *   object/embed、og:image 与 twitter:image 元数据、favicon、指向图片的链接、
 *   内联 SVG（序列化为 data URL）、canvas（可导出时转 PNG）。
 * 另提供：尺寸探测（对 DOM 外/网络嗅探到的图片补测 naturalWidth）、
 *         页面内 blob: 资源 -> data URL（供后台下载）。
 */

(() => {
  if (window.__imgSnifferInjected) return;
  window.__imgSnifferInjected = true;

  const records = new Map(); // url -> {url, ext, width, height, alt, source, size, contentType}

  const LAZY_ATTRS = [
    "data-src", "data-original", "data-lazy-src", "data-lazy",
    "data-echo", "data-image", "data-url", "data-bg", "data-background-image"
  ];

  function absUrl(raw) {
    if (!raw) return null;
    const u = String(raw).trim();
    if (!u || /^(javascript:|#|about:|mailto:)/i.test(u)) return null;
    if (/^(data|blob|https?|file):/i.test(u)) return u;
    try {
      return new URL(u, location.href).href;
    } catch (e) {
      return null;
    }
  }

  function extOf(url) {
    if (/^data:image\/svg/i.test(url)) return "svg";
    const dm = /^data:image\/([a-z0-9.+-]+)/i.exec(url);
    if (dm) {
      const t = dm[1].toLowerCase();
      if (t === "jpeg") return "jpg";
      if (t === "x-icon" || t === "vnd.microsoft.icon") return "ico";
      return t.replace("+xml", "");
    }
    if (/^data:/i.test(url)) return "data";
    if (/^blob:/i.test(url)) return "blob";
    const m = /\.([a-z0-9]{1,8})(?=$|[?#])/i.exec(url);
    return m ? m[1].toLowerCase() : "";
  }

  function add(rawUrl, info = {}) {
    const url = absUrl(rawUrl);
    if (!url) return;
    if (/^data:/i.test(url) && url.length > 8000000) return; // 超大 data URL 跳过
    let rec = records.get(url);
    if (!rec) {
      rec = { url, ext: extOf(url), width: 0, height: 0, alt: "", source: "", size: 0, contentType: "" };
      records.set(url, rec);
    }
    if (info.source) rec.source = rec.source ? rec.source + "," + info.source : info.source;
    if (info.width && info.width > rec.width) rec.width = Math.round(info.width);
    if (info.height && info.height > rec.height) rec.height = Math.round(info.height);
    if (info.alt && !rec.alt) rec.alt = String(info.alt).slice(0, 120);
  }

  // 兼容含逗号/括号的 srcset 解析
  function parseSrcset(srcset) {
    const out = [];
    if (!srcset) return out;
    const cands = [];
    let depth = 0;
    let cur = "";
    for (const ch of srcset) {
      if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        cands.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) cands.push(cur);
    for (const c of cands) {
      const t = c.trim().replace(/\s+/g, " ");
      if (!t) continue;
      const sp = t.lastIndexOf(" ");
      let url = t;
      let density = 1;
      if (sp > 0 && /^\d+(\.\d+)?[wxh]$/i.test(t.slice(sp + 1))) {
        url = t.slice(0, sp);
        density = parseFloat(t.slice(sp + 1)) || 1;
      }
      if (url) out.push({ url, density });
    }
    return out;
  }

  function pushLargest(cands, source) {
    if (!cands || !cands.length) return;
    let best = cands[0];
    for (const c of cands) if (c.density > best.density) best = c;
    add(best.url, { source });
  }

  function scanDom() {
    // 1) <img>（currentSrc、srcset 最大密度、常见懒加载属性）
    for (const img of Array.from(document.images)) {
      const cur = img.currentSrc || img.src || "";
      if (cur) {
        add(cur, {
          width: img.naturalWidth || 0,
          height: img.naturalHeight || 0,
          alt: img.alt,
          source: "img"
        });
      }
      pushLargest(parseSrcset(img.getAttribute("srcset")), "srcset");
      for (const attr of LAZY_ATTRS) {
        const v = img.getAttribute(attr);
        if (!v) continue;
        if (/srcset$/i.test(attr)) pushLargest(parseSrcset(v), "img-lazy");
        else add(v, { source: "img-lazy" });
      }
    }

    // 2) <picture><source srcset>
    for (const src of Array.from(document.querySelectorAll("picture source, source[srcset]"))) {
      pushLargest(parseSrcset(src.getAttribute("srcset")), "picture");
    }

    // 3) CSS 背景图（读 computed style，覆盖外链样式表效果；设元素数量上限防卡顿）
    const els = document.querySelectorAll("*");
    let n = 0;
    for (const el of Array.from(els)) {
      if (++n > 6000) break;
      let bg = "";
      try {
        bg = getComputedStyle(el).backgroundImage || "";
      } catch (e) {
        continue;
      }
      if (!bg || bg === "none") continue;
      const re = /url\((['"]?)([^)'"]+)\1\)/g;
      let m;
      while ((m = re.exec(bg)) !== null) {
        add(m[2], { source: "css-bg", width: el.clientWidth || 0, height: el.clientHeight || 0 });
      }
    }

    // 4) 视频封面
    for (const v of Array.from(document.querySelectorAll("video"))) {
      if (v.poster) {
        add(v.poster, {
          source: "poster",
          width: v.videoWidth || v.clientWidth || 0,
          height: v.videoHeight || v.clientHeight || 0
        });
      }
    }

    // 5) object / embed
    for (const el of Array.from(document.querySelectorAll("object[data], embed[src]"))) {
      const u = el.getAttribute("data") || el.getAttribute("src");
      if (u && /\.(jpe?g|png|gif|webp|avif|svg|bmp|ico)(?=$|[?#])/i.test(u)) {
        add(u, { source: "object" });
      }
    }

    // 6) meta / favicon
    for (const el of Array.from(document.querySelectorAll(
      'meta[property="og:image"], meta[property="og:image:url"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"]'
    ))) {
      add(el.getAttribute("content"), { source: "meta" });
    }
    for (const el of Array.from(document.querySelectorAll(
      'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel~="image_src"]'
    ))) {
      add(el.getAttribute("href"), { source: "icon" });
    }

    // 7) 指向图片的 <a href>
    for (const a of Array.from(document.querySelectorAll("a[href]"))) {
      const h = a.getAttribute("href") || "";
      if (/\.(jpe?g|png|gif|webp|avif|svg|bmp|ico|tiff?)(?=$|[?#])/i.test(h)) {
        add(h, { source: "link" });
      }
    }

    // 8) 内联 SVG -> 序列化为 data URL
    for (const svg of Array.from(document.querySelectorAll("svg"))) {
      try {
        const r = svg.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        const clone = svg.cloneNode(true);
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
        const text = new XMLSerializer().serializeToString(clone);
        add("data:image/svg+xml;charset=utf-8," + encodeURIComponent(text), {
          source: "inline-svg",
          width: r.width,
          height: r.height
        });
      } catch (e) { /* 忽略无法序列化的 SVG */ }
    }

    // 9) Canvas -> 尝试导出 PNG（跨域画布抛 SecurityError，忽略）
    for (const cv of Array.from(document.querySelectorAll("canvas"))) {
      try {
        if (!cv.width || !cv.height) continue;
        add(cv.toDataURL("image/png"), { source: "canvas", width: cv.width, height: cv.height });
      } catch (e) { /* tainted canvas */ }
    }
  }

  function collectImages() {
    return Array.from(records.values()).map((r) => ({
      url: r.url,
      ext: r.ext || "",
      width: r.width || 0,
      height: r.height || 0,
      alt: r.alt || "",
      source: r.source || "",
      size: r.size || 0,
      contentType: r.contentType || ""
    }));
  }

  // 用 Image 元素探测尺寸（跨域也可读 naturalWidth，无需 CORS）
  function probeOne(url, source) {
    return new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => {
        img.src = "";
        resolve();
      }, 8000);
      img.onload = () => {
        clearTimeout(timer);
        add(url, { width: img.naturalWidth || 0, height: img.naturalHeight || 0, source: source || "probe" });
        resolve();
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve();
      };
      img.src = url;
    });
  }

  async function fetchAsDataURL(url) {
    try {
      if (!/^(blob|data|https?):/i.test(url)) {
        return { ok: false, error: "不支持的协议" };
      }
      const resp = await fetch(url);
      if (!resp.ok && !/^blob:/i.test(url)) return { ok: false, error: "HTTP " + resp.status };
      const blob = await resp.blob();
      if (blob.size > 25 * 1024 * 1024) return { ok: false, error: "资源过大（>25MB）" };
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error || new Error("FileReader 失败"));
        fr.readAsDataURL(blob);
      });
      return { ok: true, dataUrl };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return undefined;

    if (msg.type === "scan") {
      return (async () => {
        try {
          records.clear();
          scanDom();
          const limit = Math.min(Math.max(0, msg.maxProbe | 0) || 250, 400);
          const targets = Array.from(records.values())
            .filter((r) => !r.width && /^(https?|data):/i.test(r.url) && r.url.length < 500000)
            .slice(0, limit);
          await Promise.all(targets.map((r) => probeOne(r.url, "probe")));
          await browser.runtime.sendMessage({ type: "scanResults", images: collectImages() });
          return { ok: true, count: records.size };
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
      })();
    }

    if (msg.type === "probe") {
      (async () => {
        const urls = (Array.isArray(msg.urls) ? msg.urls : []).slice(0, 200);
        await Promise.all(urls.map((u) => probeOne(u, "network")));
        try {
          await browser.runtime.sendMessage({ type: "scanResults", images: collectImages() });
        } catch (e) { /* 弹窗可能已关闭 */ }
      })();
      return undefined;
    }

    if (msg.type === "fetchAsDataURL") {
      return fetchAsDataURL(msg.url);
    }

    return undefined;
  });
})();
