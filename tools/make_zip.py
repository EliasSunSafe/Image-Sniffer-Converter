# -*- coding: utf-8 -*-
"""把扩展目录打包为 zip（zip 内使用正斜杠路径，兼容 AMO / about:addons 从文件安装）。"""
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # 扩展根目录
SRC = ROOT
OUT = os.path.join(os.path.dirname(ROOT), "firefox-image-sniffer.zip")

if os.path.exists(OUT):
    os.remove(OUT)

count = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for base, dirs, files in os.walk(SRC):
        for f in sorted(files):
            p = os.path.join(base, f)
            arc = os.path.relpath(p, SRC).replace("\\", "/")
            z.write(p, arc)
            count += 1

print("zip created: {} ({} files)".format(OUT, count))
