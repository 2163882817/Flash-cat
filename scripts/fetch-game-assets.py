"""Download original Lumi artwork and create pixel-preserving frontend crops.

Run with --download-only before reviewing the downloaded artwork. After review,
run with --offline to rebuild assets without network access. Requires Pillow.
No generated artwork, recoloring, retouching, or synthesis is performed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ORIGINALS = ROOT / "assets" / "originals"
OUTPUT = ROOT / "public" / "assets" / "lumi"
SOURCE_PAGE = "https://game.bilibili.com/lumi/"
ARTWORK = [
    ("logo", "游戏标志", "d2ff5cad466fcf0714c748009c52351378d0995f", 3, None),
    ("hero", "官方主视觉", "https://i0.hdslb.com/bfs/game-static/47a6e8d60b9b923a2ea0e4795dc8aab265293ac5.jpg", None, None),
    ("fire", "小火喵", "82cccfee6acf97ba3ac6ad65afcb0a3d0a34a1db", 44, (900, 0, 1380, 553)),
    ("capy", "卡皮巴拉", "dc3ab1cb1e67af8183ef9532f71de86983cc98d2", 49, (900, 0, 1380, 553)),
    ("jelly", "水母贝贝", "aa0a7d0f420f775c8b3c964a434e2bf11a82a389", 50, (900, 0, 1380, 553)),
    ("leaf", "小叶鼠", "04db8c0724e2de723ddde9fd0aeb3afd6b66819e", 51, (900, 0, 1380, 553)),
    ("shark", "猫鲨", "https://patchwiki.biligame.com/images/lumi/f/f0/6wal6meeeku4kd1u534wocpgff3ir9y.png", None, "alpha"),
]


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": SOURCE_PAGE})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download-only", action="store_true")
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    ORIGINALS.mkdir(parents=True, exist_ok=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    page_path = ORIGINALS / "official-page.html"
    if not args.offline:
        page_path.write_bytes(fetch(SOURCE_PAGE))
    page = page_path.read_bytes()
    urls = list(dict.fromkeys(re.findall(r"//i0\.hdslb\.com/bfs/game-static/[0-9a-f]+\.png", page.decode("utf-8"))))
    urls = ["https:" + url for url in urls]
    (ORIGINALS / "official-image-urls.json").write_text(json.dumps(urls, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    records = []
    for key, name, source, index, crop in ARTWORK:
        url = source if source.startswith("https:") else f"https://i0.hdslb.com/bfs/game-static/{source}.png"
        if index is not None and urls[index] != url:
            raise RuntimeError(f"Official artwork order changed for {key}; review the page before updating URLs.")
        official = url.startswith("https://i0.hdslb.com/")
        if official and url[6:] not in page.decode("utf-8"):
            raise RuntimeError(f"Official source URL not found in page: {url}")
        original_path = ORIGINALS / (f"{key}-profile.png" if isinstance(crop, tuple) else f"{key}{Path(url).suffix}")
        if not args.offline:
            original_path.write_bytes(fetch(url))
        raw = original_path.read_bytes()
        with Image.open(original_path) as opened:
            opened.load()
            original_size = list(opened.size)
            expected_size = (1476, 553) if isinstance(crop, tuple) else {"hero": (1920, 1080), "logo": (203, 126), "shark": (400, 300)}[key]
            if opened.size != expected_size:
                raise RuntimeError(f"Unexpected dimensions for {key}: {opened.size}, expected {expected_size}")
            record = {
                "id": key,
                "名称": name,
                "来源页面": SOURCE_PAGE if official else "https://wiki.biligame.com/lumi/",
                "来源性质": "哔哩哔哩游戏官网原图" if official else "哔哩哔哩游戏 Wiki 原图（社区资料）",
                "原图URL": url,
                "官网去重PNG列表零起始序号": index,
                "原图路径": original_path.relative_to(ROOT).as_posix(),
                "原图SHA256": sha256(raw),
                "原图字节": len(raw),
                "原图尺寸": original_size,
            }
            if not args.download_only:
                output_path = OUTPUT / f"{key}.png"
                if crop is None:
                    if Path(url).suffix == ".png":
                        output_path.write_bytes(raw)
                    else:
                        opened.save(output_path, format="PNG", optimize=True)
                    bbox = None
                    output_size = original_size
                else:
                    image = opened.convert("RGBA")
                    if isinstance(crop, tuple):
                        image = image.crop(crop)
                    bbox = image.getchannel("A").getbbox()
                    if bbox is None:
                        raise RuntimeError(f"No visible artwork in crop for {key}")
                    image = image.crop(bbox)
                    image.save(output_path, optimize=True)
                    output_size = list(image.size)
                record.update({
                    "输出路径": output_path.relative_to(ROOT).as_posix(),
                    "输出SHA256": sha256(output_path.read_bytes()),
                    "输出字节": output_path.stat().st_size,
                    "输出尺寸": output_size,
                    "处理": ("原图逐字节复制" if Path(url).suffix == ".png" else "原始JPG无损转存PNG，保留解码像素") if crop is None else "仅裁切右侧宠物区域与全透明边缘；无缩放、改色、重绘或生成",
                    "原图裁切区域XYXY": list(crop) if isinstance(crop, tuple) else None,
                    "透明边裁切区域XYXY": list(bbox) if bbox else None,
                })
            records.append(record)
            print(f"{key}: {original_size}, {len(raw):,} original bytes")
    if not args.download_only:
        manifest = {
            "游戏": "闪耀吧！噜咪",
            "记录时间UTC": datetime.now(timezone.utc).isoformat(),
            "素材策略": "仅使用游戏官网与哔哩哔哩游戏 Wiki 已存在的图片，不使用AI生成或重绘宠物。",
            "官网HTML": {"路径": page_path.relative_to(ROOT).as_posix(), "URL": SOURCE_PAGE, "SHA256": sha256(page)},
            "素材": records,
            "原图总字节": sum(record["原图字节"] for record in records),
            "前端PNG总字节": sum(record["输出字节"] for record in records),
        }
        (ROOT / "docs" / "素材来源.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Frontend PNG total: {manifest['前端PNG总字节']:,} bytes")


if __name__ == "__main__":
    main()
