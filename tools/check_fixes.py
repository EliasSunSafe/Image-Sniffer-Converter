# -*- coding: utf-8 -*-
"""静态检查：onBeforeNavigate 已移除、test-page 已外链脚本。"""
import io

bg = io.open(r"D:\dsh\project4\firefox-image-sniffer\background.js", encoding="utf-8").read()
print("background.js has no onBeforeNavigate:", "onBeforeNavigate" not in bg)
print("background.js uses webRequest.onBeforeRequest.addListener:", "webRequest.onBeforeRequest.addListener" in bg)

h = io.open(r"D:\dsh\project4\firefox-image-sniffer\tools\test-page.html", encoding="utf-8").read()
print("test-page.html script tag count:", h.count("<script"))
external = '<script src="test-page.js"></script>' in h
print("test-page.html uses external script only:", external)
