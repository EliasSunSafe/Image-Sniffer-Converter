# 图片嗅探器（Image Sniffer & Converter）— Firefox 桌面版扩展

嗅探当前网页中的各种格式图片（JPG / PNG / GIF / WebP / AVIF / SVG / BMP / ICO / APNG），支持批量下载、格式转换（PNG / JPEG / WebP，含质量与缩放）、文件名模板与子目录保存。所有处理均在本地完成，不上传任何数据。

## 功能

- **DOM 嗅探**：`<img>`（含 currentSrc / srcset 最大密度）、常见懒加载属性（data-src、data-original、data-lazy-src 等）、`<picture><source>`、CSS 背景图（读取 computed style，覆盖外链样式表效果）、`<video poster>`、object / embed、`og:image` 与 `twitter:image` 元数据、favicon、指向图片的 `<a href>`、内联 SVG（自动序列化为 data URL）、`<canvas>`（未被跨域污染时导出 PNG）。
- **网络层嗅探**：通过 webRequest 捕获页面实际加载的图片响应（含 XHR / fetch 返回的图片、动态插入的图片），补充文件大小与真实 Content-Type；对 DOM 之外的图片自动探测尺寸。
- **多框架**：iframe（含 about:blank / srcdoc）内的图片同样纳入扫描；对扩展安装前就已打开的页面，扫描时自动注入脚本，无需先刷新。
- **批量下载**：格式 chips 筛选、最小宽高、隐藏小图（<40px）、搜索，全选 / 清空 / 反选（针对筛选结果）；每行可单独"原图 / 转换"下载；重名自动 uniquify。
- **格式转换**：PNG / JPEG（质量滑杆、透明像素按背景色填充）/ WebP（若本 Firefox 支持导出则启用，否则自动禁用）；按百分比缩放或限制最大宽度；超大图自动降采样（画布上限保护）。
- **保存规则**：子文件夹 + 文件名模板 `{index} {name} {ext} {w} {h} {title} {date}`。
- **右键菜单**：任意图片上"下载原图 / 转换并下载 → PNG / JPEG / WebP"。

## 安装

> 本扩展已在 manifest 中按 Mozilla 新政策声明 `data_collection_permissions: { "required": ["none"] }`（不收集任何数据）；相应最低版本要求为 Firefox 140+（桌面）/ Firefox for Android 142+，更旧的版本不在支持范围。

### 方式一：临时加载（开发 / 试用，重启浏览器后失效）

1. Firefox 打开 `about:debugging#/runtime/this-firefox`
2. 点击"临时载入附加组件…"
3. 选择本目录下的 `manifest.json`

### 方式二：永久安装

- **Firefox 开发者版 / Nightly / ESR**：在 `about:config` 将 `xpinstall.signatures.required` 设为 `false`，然后在 about:addons 齿轮菜单选择"从文件安装附加组件"，选中 `firefox-image-sniffer.zip`。
- **Firefox 正式版**：需要经 addons.mozilla.org（AMO）签名——把 `firefox-image-sniffer.zip` 上传到 AMO"提交新附加组件"（自用建议选择 Unlisted 渠道），审核通过后即可安装。

## 使用

1. 打开任意有图片的页面，点击工具栏图标；
2. 面板自动扫描（复杂页面约 1–4 秒），列表显示缩略图、尺寸、格式、大小、来源；
3. 用格式 chips / 最小宽高 / 搜索筛选，勾选目标图片；
4. 底部选择"原格式 / PNG / JPEG / WebP"、质量与缩放，点击"下载所选"；
5. 文件保存在浏览器默认下载目录的 `ImageSniffer/` 子目录（可在设置中修改）。

本地测试页：`tools/test-page.html`，在 `tools` 目录运行 `python -m http.server 8000` 后访问 <http://127.0.0.1:8000/test-page.html>（覆盖 img / srcset / 懒加载 / CSS 背景 / picture / poster / 内联 SVG / Canvas / Blob URL / og:image / 图片链接等场景）。

## 文件名模板变量

| 变量 | 含义 |
| --- | --- |
| `{index}` | 本次下载批次的序号（从 1 开始） |
| `{name}` | 原文件名（不含扩展名；data / blob 图为生成名） |
| `{ext}` | 目标扩展名（转换后） |
| `{w}` / `{h}` | 转换后宽 / 高 |
| `{title}` | 页面标题（已做文件名清洗） |
| `{date}` | 日期 YYYY-MM-DD |

## 已知限制

- Firefox 的 `canvas.toBlob` 不支持 WebP 编码：扩展启动时自动检测，不支持则禁用 WebP 选项（PNG / JPEG 不受影响）。
- GIF / APNG / 动态 WebP 转换时仅取第一帧（选"原格式"下载则完整保留）。
- JPEG 无透明通道，透明像素按设置页的"JPEG 背景色"填充（默认白色）。
- HEIC / TIFF 等浏览器不支持的编码：可嗅探到 URL，但转换与尺寸探测会失败并在错误列表中提示。
- 开启防盗链（校验 Referer）的站点，后台抓取可能 403；此类图片建议改用"原图"直下（走浏览器下载器）。浏览器内部页面（about:*、AMO 等）无法扫描。
- 网络嗅探仅在内存中保留每个标签页最近 800 条图片响应记录，不落盘。

## 目录结构

```
firefox-image-sniffer/
├─ manifest.json
├─ background.js        # 网络嗅探、扫描聚合、转换管线、下载、右键菜单
├─ content/content.js   # DOM 扫描、尺寸探测、blob→dataURL
├─ popup/               # 工具栏面板（列表 / 筛选 / 转换 / 下载）
├─ options/             # 设置页
├─ icons/               # 图标
└─ tools/               # gen_assets.py（重生成图标/测试页）、test-page.html、make_zip.py
```
