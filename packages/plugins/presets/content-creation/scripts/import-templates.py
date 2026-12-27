#!/usr/bin/env python3
"""
Import the visible OpenTV Prism template catalog into this plugin.

Source: the local Prism publication snapshot written by the upstream app
(`~/.opentv/cache/prism-templates/prod/59e8f943-a7b5-4279-a93e-63230b575004.publication.json`)
and the template bundles referenced by it (`bundleUrl`). Bundles are reused from
`--bundles` when present and downloaded otherwise.

Outputs (generated; do not edit by hand):
  src/studio/template-data/catalog.json            metadata for every visible template
  src/studio/template-data/graphs/<template>.json  compact main-canvas graph (nodes + edges)
  src/assets/template-covers/<template>.<ext> cover image bytes
"""

import argparse
import concurrent.futures
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

DEFAULT_PUBLICATION = Path.home() / ".opentv/cache/prism-templates/prod/59e8f943-a7b5-4279-a93e-63230b575004.publication.json"
PLUGIN_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BUNDLES_DIR = PLUGIN_ROOT / ".tmp-template-catalog/bundles"
OUT_CATALOG = PLUGIN_ROOT / "src/studio/template-data/catalog.json"
OUT_GRAPHS = PLUGIN_ROOT / "src/studio/template-data/graphs"
OUT_COVERS = PLUGIN_ROOT / "src/assets/template-covers"

CATEGORY_MAP = {
    "short-drama": "short-drama",
    "comic-drama": "comic-drama",
    "pet-ip": "pet-ip",
    "game-ad": "game-ad",
    "commercial": "commercial",
    "mv": "mv",
}
NODE_DATA_KEYS = (
    "label",
    "nodeType",
    "prompt",
    "aspectRatio",
    "resolution",
    "durationSec",
    "model",
    "mode",
    "voiceId",
    "speakerVoice",
    "audioTrackKind",
    "dialogueText",
    "outputText",
    "scriptShots",
    "generateAudio",
    "presets",
)


def fetch_bytes(url: str, timeout: int = 25) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "open-astravia-template-import/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def sniff_extension(data: bytes) -> str:
    if data.startswith(b"\xff\xd8"):
        return "jpg"
    if data.startswith(b"\x89PNG"):
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:4] == b"GIF8":
        return "gif"
    return "jpg"


def compact_node(node: dict) -> dict:
    data = node.get("data") or {}
    out_data = {"nodeType": data.get("nodeType") or node.get("type"), "status": "idle"}
    for key in NODE_DATA_KEYS:
        if key in data and data[key] not in (None, "", [], {}):
            out_data[key] = data[key]
    assets = [asset for asset in (data.get("outputAssets") or []) if isinstance(asset, dict) and asset.get("url")]
    if assets:
        asset = next((item for item in assets if item.get("role") == "first_frame"), assets[0])
        out_data["mediaUrl"] = asset["url"]
        out_data["mediaKind"] = asset.get("kind") or ("video" if node.get("type") == "video" else "image")
        if asset.get("mimeType"):
            out_data["mediaMimeType"] = asset["mimeType"]
        if asset.get("name"):
            out_data["mediaName"] = asset["name"]
    position = node.get("position") or {}
    return {
        "id": node.get("id"),
        "type": node.get("type"),
        "position": {"x": position.get("x", 0), "y": position.get("y", 0)},
        "data": out_data,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--publication", default=str(DEFAULT_PUBLICATION))
    parser.add_argument("--bundles", default=str(DEFAULT_BUNDLES_DIR))
    parser.add_argument("--covers-only", action="store_true")
    args = parser.parse_args()
    bundles_dir = Path(args.bundles)

    publication = json.loads(Path(args.publication).read_text(encoding="utf-8"))
    zh_templates = publication["content"]["zh-CN"]["templates"]
    en_by_id = {item["id"]: item for item in publication["content"].get("en", {}).get("templates", [])}

    OUT_GRAPHS.mkdir(parents=True, exist_ok=True)
    OUT_COVERS.mkdir(parents=True, exist_ok=True)
    if not args.covers_only:
        for existing in OUT_GRAPHS.glob("*.json"):
            existing.unlink()

    catalog = []
    cover_jobs = []  # (template_id, url)
    stats = {"templates": 0, "graphs": 0, "nodes": 0, "media": 0, "covers": 0}
    for template in zh_templates:
        if not template.get("isVisible"):
            continue
        stats["templates"] += 1
        template_id = template["id"]
        en = en_by_id.get(template_id, {})
        category = CATEGORY_MAP.get(template.get("category") or "", "workflow")
        entry = {
            "id": template_id,
            "titleZh": template.get("name") or template_id,
            "titleEn": en.get("name") or template.get("name") or template_id,
            "subtitleZh": template.get("summary") or "",
            "subtitleEn": en.get("summary") or template.get("summary") or "",
            "badgeZh": template.get("badge") or "官方模板",
            "badgeEn": en.get("badge") or template.get("badge") or "Template",
            "category": category,
            "kind": template.get("kind") or (category if category != "workflow" else "video"),
            "aspectRatio": template.get("aspectRatio") or "16:9",
            "nodeCount": template.get("nodeCount") or 0,
            "estCost": template.get("estCost") or "~$0.25",
            "posterGradient": template.get("posterGradient") or "linear-gradient(135deg, #10151f 0%, #1d2a3a 52%, #2a3f58 100%)",
            "posterAccent": template.get("posterAccent") or "#60a5fa",
            "posterTagZh": template.get("posterTag") or (template.get("tags") or ["模板"])[0],
            "posterTagEn": en.get("posterTag") or template.get("posterTag") or "TEMPLATE",
            "featured": bool(template.get("featured")),
            "workflowMode": template.get("workflowMode") or "canvas",
            "hasGraph": False,
            "author": template.get("author") or "",
            "tags": template.get("tags") or [],
            "models": template.get("models") or [],
        }
        for source_key in ("durationLabel", "episodesLabel", "sourceUrl", "creationPrompt"):
            if template.get(source_key):
                entry[source_key] = template[source_key]
        if template.get("previewVideoUrl"):
            entry["sampleVideo"] = template["previewVideoUrl"]

        # Existing local cover from a previous run skips re-downloading.
        existing_cover = next((OUT_COVERS.glob(f"{template_id}.*")), None)
        if existing_cover is not None:
            entry["coverFile"] = existing_cover.name
            stats["covers"] += 1

        bundle_path = None
        if template.get("bundleSha256"):
            cached = bundles_dir / f"{template['bundleSha256']}.zip"
            if not cached.exists():
                cached.parent.mkdir(parents=True, exist_ok=True)
                try:
                    cached.write_bytes(fetch_bytes(template.get("bundleUrl") or f"https://r.open-design.ai/files/{template['bundleSha256']}"))
                except Exception as error:  # noqa: BLE001
                    print(f"bundle download failed for {template_id}: {error}", file=sys.stderr)
            if cached.exists():
                bundle_path = cached

        if entry.get("coverFile") is None and bundle_path is not None:
            try:
                with zipfile.ZipFile(bundle_path) as archive:
                    cover_entry = next(
                        (name for name in archive.namelist() if name.lower().endswith(("cover.jpg", "cover.webp", "cover.png"))),
                        None,
                    )
                    if cover_entry:
                        cover_bytes = archive.read(cover_entry)
                        cover_file = f"{template_id}.{sniff_extension(cover_bytes)}"
                        (OUT_COVERS / cover_file).write_bytes(cover_bytes)
                        entry["coverFile"] = cover_file
                        stats["covers"] += 1
            except Exception as error:  # noqa: BLE001
                print(f"bundle cover failed for {template_id}: {error}", file=sys.stderr)
        if entry.get("coverFile") is None and template.get("coverImageUrl"):
            cover_jobs.append((template_id, template["coverImageUrl"]))

        if bundle_path is not None and not args.covers_only:
            with zipfile.ZipFile(bundle_path) as archive:
                canvases = sorted(name for name in archive.namelist() if name.endswith(".canvas.json"))
                main_canvas = next((name for name in canvases if name.endswith("canvas-1.canvas.json")), canvases[0] if canvases else None)
                if main_canvas:
                    canvas = json.loads(archive.read(main_canvas))
                    nodes = [compact_node(node) for node in canvas.get("nodes", []) if node.get("id")]
                    edges = [
                        {"id": edge.get("id") or f"e-{index}", "source": edge.get("source"), "target": edge.get("target")}
                        for index, edge in enumerate(canvas.get("edges", []))
                        if edge.get("source") and edge.get("target")
                    ]
                    if nodes:
                        (OUT_GRAPHS / f"{template_id}.json").write_text(
                            json.dumps({"nodes": nodes, "edges": edges}, ensure_ascii=False, separators=(",", ":")),
                            encoding="utf-8",
                        )
                        stats["graphs"] += 1
                        stats["nodes"] += len(nodes)
                        stats["media"] += sum(1 for node in nodes if node["data"].get("mediaUrl"))
                        entry["nodeCount"] = entry["nodeCount"] or len(nodes)
                        entry["hasGraph"] = True
                        entry["previewNodes"] = [
                            {
                                "id": node["id"],
                                "type": node["type"],
                                "position": {"x": 0, "y": 0},
                                "data": {
                                    key: node["data"][key]
                                    for key in ("label", "nodeType", "model")
                                    if node["data"].get(key)
                                },
                            }
                            for node in nodes[:8]
                        ]
        catalog.append(entry)

    if cover_jobs:
        def download(job):
            template_id, url = job
            try:
                data = fetch_bytes(url, timeout=20)
                cover_file = f"{template_id}.{sniff_extension(data)}"
                (OUT_COVERS / cover_file).write_bytes(data)
                return template_id, cover_file
            except Exception as error:  # noqa: BLE001
                print(f"cover download failed for {template_id}: {error}", file=sys.stderr)
                return template_id, None

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            for template_id, cover_file in pool.map(download, cover_jobs):
                if cover_file:
                    stats["covers"] += 1
                    for entry in catalog:
                        if entry["id"] == template_id:
                            entry["coverFile"] = cover_file
                            break

    OUT_CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
