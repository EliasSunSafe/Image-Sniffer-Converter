# -*- coding: utf-8 -*-
"""生成扩展图标与本地测试页。运行: python tools/gen_assets.py"""
import base64
import io
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(ROOT, "icons")
TOOLS = os.path.join(ROOT, "tools")
os.makedirs(ICONS, exist_ok=True)
os.makedirs(TOOLS, exist_ok=True)


def make_icon(size):
    S = 4  # 4x 超采样后缩小，保证边缘平滑
    W = size * S
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    top, bottom = (79, 70, 229), (147, 51, 234)
    for y in range(W):
        t = y / max(1, W - 1)
        c = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
        d.line([(0, y), (W, y)], fill=c)
    white = (255, 255, 255, 255)
    lw = max(2, int(W * 0.045))
    # 照片框
    d.rounded_rectangle([W * 0.16, W * 0.20, W * 0.84, W * 0.74], radius=int(W * 0.07), outline=white, width=lw)
    # 太阳
    r = W * 0.05
    d.ellipse([W * 0.30 - r, W * 0.33 - r, W * 0.30 + r, W * 0.33 + r], fill=white)
    # 山
    d.polygon([(W * 0.22, W * 0.70), (W * 0.42, W * 0.46), (W * 0.58, W * 0.70)], fill=white)
    d.polygon([(W * 0.48, W * 0.70), (W * 0.63, W * 0.53), (W * 0.78, W * 0.70)], fill=white)
    # 放大镜（嗅探意象）
    cx, cy, mr = W * 0.66, W * 0.66, W * 0.14
    d.ellipse([cx - mr, cy - mr, cx + mr, cy + mr], outline=white, width=lw)
    d.line([(cx + mr * 0.7, cy + mr * 0.7), (cx + mr * 1.45, cy + mr * 1.45)], fill=white, width=max(3, int(W * 0.06)))
    # 圆角蒙版
    mask = Image.new("L", (W, W), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(W * 0.22), fill=255)
    img.putalpha(mask)
    return img.resize((size, size), Image.LANCZOS)


for s in (48, 96):
    make_icon(s).save(os.path.join(ICONS, "icon-{}.png".format(s)))


def grad_png(w, h, c1, c2):
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            t = (x / max(1, w - 1) + y / max(1, h - 1)) / 2
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))
    return img


def b64(img, fmt="PNG", **kw):
    buf = io.BytesIO()
    img.save(buf, fmt, **kw)
    return base64.b64encode(buf.getvalue()).decode("ascii")


png1 = b64(grad_png(160, 100, (66, 133, 244), (255, 123, 0)))
png2x = b64(grad_png(320, 200, (52, 168, 83), (251, 188, 5)))
jpg1 = b64(grad_png(160, 100, (234, 67, 53), (255, 255, 255)), "JPEG", quality=85)
gif1 = b64(grad_png(80, 60, (155, 89, 182), (46, 204, 113)), "GIF")
cssbg = b64(grad_png(64, 64, (241, 196, 15), (230, 126, 34)))

webp_note = "WebP（data URL）"
try:
    webp1 = b64(grad_png(160, 100, (0, 168, 255), (0, 0, 0)), "WEBP", quality=85)
except Exception:
    webp1 = png1
    webp_note = "WebP（本机 Pillow 不支持编码，已退化为 PNG 占位）"

html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>图片嗅探器测试页</title>
<style>
  body {{ font: 15px/1.6 system-ui, sans-serif; margin: 24px; background: #f5f6fa; }}
  h1 {{ font-size: 20px; }}
  .hero {{ width: 220px; height: 220px; background-image: url("data:image/png;base64,{cssbg}");
          background-size: cover; border-radius: 12px; }}
  .demo {{ display: flex; gap: 20px; flex-wrap: wrap; align-items: flex-start; }}
  figure {{ margin: 0; }}
  figcaption {{ font-size: 12px; color: #555; max-width: 180px; }}
</style>
<meta property="og:image" content="data:image/png;base64,{png1}">
<meta name="twitter:image" content="data:image/png;base64,{png1}">
</head>
<body>
<h1>图片嗅探器 · 本地测试页</h1>
<p>点击工具栏图标打开嗅探面板，本页包含：img / srcset / 懒加载 data-src / picture / CSS 背景 /
视频封面 / 内联 SVG / Canvas / Blob URL / og:image 元数据 / 图片链接。</p>
<div class="demo">
  <figure><img width="160" src="data:image/png;base64,{png1}" alt="PNG 渐变图"><figcaption>PNG（data URL）</figcaption></figure>
  <figure><img width="160" src="data:image/jpeg;base64,{jpg1}" alt="JPEG 渐变图"><figcaption>JPEG（data URL）</figcaption></figure>
  <figure><img width="120" src="data:image/gif;base64,{gif1}" alt="GIF 图"><figcaption>GIF（data URL）</figcaption></figure>
  <figure><img width="160" src="data:image/webp;base64,{webp1}" alt="WebP 图"><figcaption>{webp_note}</figcaption></figure>
  <figure>
    <img width="160" src="data:image/png;base64,{png1}" srcset="data:image/png;base64,{png1} 1x, data:image/png;base64,{png2x} 2x" alt="srcset 图">
    <figcaption>img + srcset（1x/2x，嗅探取最大密度）</figcaption>
  </figure>
  <figure><img width="160" data-src="data:image/png;base64,{png2x}" alt="懒加载占位"><figcaption>懒加载（data-src，无 src）</figcaption></figure>
  <figure><div class="hero"></div><figcaption>CSS 背景图</figcaption></figure>
  <figure>
    <picture>
      <source srcset="data:image/png;base64,{png2x}" media="(min-width: 10px)">
      <img width="160" src="data:image/png;base64,{png1}" alt="picture 图">
    </picture>
    <figcaption>picture / source</figcaption>
  </figure>
  <figure>
    <video width="160" controls poster="data:image/png;base64,{png1}"></video>
    <figcaption>video poster</figcaption>
  </figure>
  <figure>
    <svg width="140" height="90" viewBox="0 0 140 90"><rect width="140" height="90" rx="12" fill="#1e293b"/><circle cx="34" cy="30" r="12" fill="#facc15"/><path d="M8 82 L46 34 L70 62 L88 44 L132 82 Z" fill="#38bdf8"/></svg>
    <figcaption>内联 SVG（嗅探面板序列化为 data URL）</figcaption>
  </figure>
  <figure>
    <canvas id="cv" width="180" height="120" style="border: 1px solid #999"></canvas>
    <figcaption>Canvas（嗅探面板尝试导出 PNG）</figcaption>
  </figure>
  <figure>
    <img id="blobImg" width="160" alt="Blob 图">
    <figcaption>Blob URL（运行时生成）</figcaption>
  </figure>
  <figure>
    <a href="data:image/png;base64,{png2x}" download>直接下载 png2x</a><br>
    <a href="data:image/jpeg;base64,{jpg1}" download>直接下载 jpg</a>
    <figcaption>指向图片的链接（嗅探"图片链接"来源）</figcaption>
  </figure>
</div>
<script src="test-page.js"></script>
</body>
</html>
""".format(cssbg=cssbg, png1=png1, png2x=png2x, jpg1=jpg1, gif1=gif1, webp1=webp1, webp_note=webp_note)

with open(os.path.join(TOOLS, "test-page.html"), "w", encoding="utf-8") as f:
    f.write(html)

# 外链脚本（扩展包内默认 CSP 禁止内联脚本；同包外链脚本不受限）
test_js = """'use strict';
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const g = ctx.createLinearGradient(0, 0, 180, 120);
g.addColorStop(0, '#ff7a59');
g.addColorStop(1, '#7a5cff');
ctx.fillStyle = g;
ctx.fillRect(0, 0, 180, 120);
ctx.fillStyle = '#fff';
ctx.beginPath();
ctx.arc(50, 40, 16, 0, Math.PI * 2);
ctx.fill();
cv.toBlob((blob) => {
  document.getElementById('blobImg').src = URL.createObjectURL(blob);
});
"""

with open(os.path.join(TOOLS, "test-page.js"), "w", encoding="utf-8") as f:
    f.write(test_js)

print("assets generated:", ICONS)
print("test page:", os.path.join(TOOLS, "test-page.html"))
print("test script:", os.path.join(TOOLS, "test-page.js"))
