"use strict";

/* 图片嗅探器 - 设置页 */

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  subfolder: "ImageSniffer",
  filenameTemplate: "{index}_{name}",
  jpegQuality: 0.92,
  webpQuality: 0.9,
  jpegBackground: "#ffffff",
  scaleMode: "none",
  scalePercent: 100,
  maxWidth: 1920,
  sniffNetwork: true
};

function reflectRanges() {
  $("jpegQualityVal").textContent = $("jpegQuality").value + "%";
  $("webpQualityVal").textContent = $("webpQuality").value + "%";
}

async function load() {
  const s = await browser.storage.local.get(DEFAULTS);
  $("subfolder").value = s.subfolder || "";
  $("filenameTemplate").value = s.filenameTemplate || "{index}_{name}";
  $("jpegQuality").value = Math.round((s.jpegQuality != null ? s.jpegQuality : 0.92) * 100);
  $("webpQuality").value = Math.round((s.webpQuality != null ? s.webpQuality : 0.9) * 100);
  $("jpegBackground").value = s.jpegBackground || "#ffffff";
  $("scaleMode").value = s.scaleMode || "none";
  $("scalePercent").value = s.scalePercent != null ? s.scalePercent : 100;
  $("maxWidth").value = s.maxWidth != null ? s.maxWidth : 1920;
  $("sniffNetwork").checked = !!s.sniffNetwork;
  reflectRanges();
}

async function save() {
  await browser.storage.local.set({
    subfolder: $("subfolder").value.trim(),
    filenameTemplate: $("filenameTemplate").value.trim() || "{index}_{name}",
    jpegQuality: Math.min(1, Math.max(0.3, (parseInt($("jpegQuality").value, 10) || 92) / 100)),
    webpQuality: Math.min(1, Math.max(0.3, (parseInt($("webpQuality").value, 10) || 90) / 100)),
    jpegBackground: $("jpegBackground").value,
    scaleMode: $("scaleMode").value,
    scalePercent: Math.min(500, Math.max(5, parseInt($("scalePercent").value, 10) || 100)),
    maxWidth: Math.max(16, parseInt($("maxWidth").value, 10) || 1920),
    sniffNetwork: $("sniffNetwork").checked
  });
  $("saved").textContent = "已保存 ✓";
  setTimeout(() => { $("saved").textContent = ""; }, 2500);
}

$("jpegQuality").addEventListener("input", reflectRanges);
$("webpQuality").addEventListener("input", reflectRanges);
$("saveBtn").addEventListener("click", save);
$("resetBtn").addEventListener("click", async () => {
  await browser.storage.local.set(DEFAULTS);
  await load();
  $("saved").textContent = "已恢复默认 ✓";
  setTimeout(() => { $("saved").textContent = ""; }, 2500);
});

load();
