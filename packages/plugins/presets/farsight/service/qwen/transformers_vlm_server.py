#!/usr/bin/env python3
"""Lightweight OpenAI-compatible HTTP server for local Transformers VLM models.

Runs on Windows/Linux without Ollama: loads a locally downloaded Qwen2.5-VL model
directory with Transformers and serves /v1/models and /v1/chat/completions.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import torch
from PIL import Image
from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration

MODEL_LOCK = threading.Lock()
MODEL = None
PROCESSOR = None
MODEL_ID = "qwen2.5-vl-3b-instruct"
MODEL_DIR = ""


def decode_image(url: str) -> Image.Image | None:
    if not url:
        return None
    if url.startswith("data:image/"):
        _, _, b64_data = url.partition(",")
        try:
            return Image.open(io.BytesIO(base64.b64decode(b64_data))).convert("RGB")
        except Exception:
            return None
    if os.path.exists(url):
        try:
            return Image.open(url).convert("RGB")
        except Exception:
            return None
    return None


def normalize_messages(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[Image.Image]]:
    normalized: list[dict[str, Any]] = []
    images: list[Image.Image] = []
    for msg in messages:
        role = str(msg.get("role") or "user")
        content = msg.get("content")
        if isinstance(content, str):
            normalized.append({"role": role, "content": content})
            continue
        if not isinstance(content, list):
            normalized.append({"role": role, "content": ""})
            continue
        items: list[dict[str, Any]] = []
        for part in content:
            if isinstance(part, str):
                items.append({"type": "text", "text": part})
                continue
            if not isinstance(part, dict):
                continue
            ptype = part.get("type")
            if ptype == "text" and isinstance(part.get("text"), str):
                items.append({"type": "text", "text": part["text"]})
            elif ptype == "image_url":
                img_obj = part.get("image_url")
                url = img_obj.get("url") if isinstance(img_obj, dict) else (img_obj if isinstance(img_obj, str) else "")
                image = decode_image(url)
                if image is not None:
                    images.append(image)
                    items.append({"type": "image"})
        normalized.append({"role": role, "content": items})
    return normalized, images


class VlmRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("FARSIGHT_VLM_VERBOSE") == "1":
            super().log_message(format, *args)

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path in ("/", "/health"):
            self._send_json(
                200,
                {
                    "ok": True,
                    "ready": MODEL is not None,
                    "model": MODEL_ID,
                    "modelDir": MODEL_DIR,
                    "engine": "transformers",
                },
            )
            return
        if self.path.startswith("/v1/models"):
            self._send_json(
                200,
                {
                    "object": "list",
                    "data": [{"id": MODEL_ID, "object": "model", "owned_by": "farsight-local"}],
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if not self.path.startswith("/v1/chat/completions"):
            self._send_json(404, {"error": "not found"})
            return
        content_len = int(self.headers.get("Content-Length") or "0")
        raw_body = self.rfile.read(content_len) if content_len > 0 else b"{}"
        try:
            body = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": f"invalid json: {exc}"})
            return
        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            self._send_json(400, {"error": "missing messages"})
            return
        max_new_tokens = int(body.get("max_new_tokens") or body.get("max_tokens") or 420)
        try:
            normalized, images = normalize_messages(messages)
            prompt = PROCESSOR.apply_chat_template(
                normalized,
                add_generation_prompt=True,
                tokenize=False,
            )
            inputs = PROCESSOR(
                text=[prompt],
                images=images or None,
                padding=True,
                return_tensors="pt",
            )
            if images:
                inputs = inputs.to(MODEL.device)
            with MODEL_LOCK, torch.inference_mode():
                generated = MODEL.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
            input_len = inputs["input_ids"].shape[1]
            text = PROCESSOR.batch_decode(generated[:, input_len:], skip_special_tokens=True)[0]
            self._send_json(
                200,
                {
                    "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
                    "object": "chat.completion",
                    "created": int(time.time()),
                    "model": MODEL_ID,
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": text},
                            "finish_reason": "stop",
                        }
                    ],
                },
            )
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main() -> None:
    global MODEL, PROCESSOR, MODEL_ID, MODEL_DIR
    parser = argparse.ArgumentParser(description="Astravia Farsight local Transformers VLM server")
    parser.add_argument("--model", required=True)
    parser.add_argument("--model-id", default="qwen2.5-vl-3b-instruct")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8086)
    args = parser.parse_args()

    MODEL_DIR = os.path.abspath(args.model)
    MODEL_ID = args.model_id
    print(f"[transformers-vlm] Loading {MODEL_DIR} ...", flush=True)
    PROCESSOR = AutoProcessor.from_pretrained(MODEL_DIR, local_files_only=True)
    MODEL = Qwen2_5_VLForConditionalGeneration.from_pretrained(
        MODEL_DIR,
        local_files_only=True,
        torch_dtype="auto",
        device_map="auto" if torch.cuda.is_available() else None,
    )
    MODEL.eval()
    print(f"[transformers-vlm] Ready on http://{args.host}:{args.port}", flush=True)

    server = ThreadingHTTPServer((args.host, args.port), VlmRequestHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
