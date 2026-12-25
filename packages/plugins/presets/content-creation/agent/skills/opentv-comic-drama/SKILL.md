---
name: opentv-comic-drama
description: End-to-end AI motion comic (漫剧 / 动态漫画) production playbook for OpenDesign TV - novel/script -> entity extraction & consistency lock -> stylized panels (Nano Banana 3 / GPT Image 2.6 / Seedream 5.0) -> motion/ref2v/extend/upscale video -> multi-speaker voiceover -> FFmpeg + SRT final.mp4.
---

# OpenDesign TV Motion Comic (漫剧) Playbook

Use this playbook when producing stylized anime, guofeng cyber, or webtoon motion comics (`kind: 'comic-drama'`, `9:16` vertical or `16:9` horizontal).

## 1. Channel-First Model Selection (OpenDesign vs BYOK)

**Always call `opentv_list_models` first and pick ONLY models with `available: true`.**

- **OpenDesign Account (signed in, no BYOK API keys)**: use `available: true` `opendesign:*` models (e.g. `opendesign:nano-banana-3`, `opendesign:happywan`, `opendesign:magi-2`, OpenDesign TTS), or **omit `model`** when adding nodes so OpenDesign TV automatically binds the signed-in OpenDesign channel per modality/mode. Do NOT hardcode unconfigured AtlasCloud model IDs.
- **AtlasCloud BYOK (configured, `available: true`)**: use the motion-comic model stack below:

| Stage | Recommended BYOK Model | Alternative | Why |
| --- | --- | --- | --- |
| Story & Entity Extraction (`text` / `director`) | `deepseek-ai/deepseek-v4.1-flash` or `xiaomi/mimo-v2.6-pro` | `openai/gpt-6.3-astra-codex` | Crisp Chinese novel adaptation & `StoryEntity` character/prop extraction |
| Panel Prototyping (`image`) | `openai/gpt-image-2.5-flare/text-to-image` ($0.003/img) | `qwen-image-3.0/text-to-image` ($0.015/img) | Ultra-low-cost layout & composition drafts |
| Final Comic Panels & Edits (`image`) | `google/nano-banana-3/text-to-image` ($0.017/img) & `google/nano-banana-3/edit` | `openai/gpt-image-2.6-flare/text-to-image` / `bytedance/seedream-v5.0-flash/text-to-image` | Sharp ink lines, cel-shading, consistent characters |
| Panel Upscale (`image` `mode: 'upscale'`) | `atlascloud/image-upscaler` ($0.01/img) | — | Crisp linework & 2x resolution before motion |
| Panel-to-Motion & Ref2V (`video`) | `minimax/h3/image-to-video` ($0.038/s), `minimax/h3-fast/reference-to-video` ($0.044/s), `alibaba/happywan/image-to-video` ($0.045/s) | `sand-ai/magi-2/image-to-video` ($0.08/s), `black-forest-labs/flux-3/first-last-frame-to-video` ($0.17) | Preserves illustration linework while animating hair, cape, particles, and camera pan |
| Video Extend & Upscale (`video`) | `alibaba/happywan/video-extend` ($0.045/s), `atlascloud/video-upscaler` ($0.018) | `alibaba/wan-2.5/video-extend` ($0.052/s) | Extend dramatic action beats & sharpen final export |
| Multi-Speaker Narration & Voices (`audio`) | `alibaba/qwen-audio-3.1-tts-flash/text-to-speech` ($0.003/req) or `google/gemini-2.5-flash-tts` | `elevenlabs/v4-turbo/text-to-speech` | Choose distinct narrator and character voices from the selected model's `inputContract.capabilities.voices` or omit for its default. Use `Fenrir` and `Kore` only with Gemini. |
| BGM & SFX (`audio`) | `minimax/music-3.0` ($0.018/track) + `elevenlabs/sfx-v3/text-to-sound-effects` | `bytedance/seed-audio-1.5/text-to-audio` | Guofeng instruments, sword clashes, cyber hums |

## 2. Motion Comic Visual & Consistency Rules

1. **Extract Entities & Lock Art Direction Up Front**:
   - Call `opentv_extract_entities` on the novel chapter to capture `character`, `scene`, and `prop` entities with voice assignments.
   - Combine one Style preset (`style-guofeng-cyber-comic` or `style-korean-webtoon`) and one Palette preset (`palette-ink-crimson-gold` or `palette-violet-magenta`) inside `canvas.consistencyLock` (`locked: true`) across ALL panels.
2. **Character Reference Sheets & Multi-Ref Editing**:
   - Generate a clean character turnaround sheet (`char-shenqing-sword`, `char-suwan-hacker`, etc.) first (`assets/characters/`).
   - Wire the character sheet into panel `image` nodes (`google/nano-banana-3/edit`) or directly into `video` nodes (`mode: 'reference-to-video'` with `minimax/h3-fast/reference-to-video`) so outfit motifs and cybernetic limbs never drift.
3. **Animated Comic Motion & Take History**:
   - Prompt the `video` node for *layered 2.5D motion*: subtle parallax camera push/pan (`cam-dolly-in-closeup`, `cam-crane-reveal`), glowing particles, wind in robes/hair, while preserving comic linework (`maintain stylized anime illustration style, no photorealistic morph`).
   - Use A/B branches (`minimax/h3` vs `sand-ai/magi-2`) and `takeHistory` (`v1 / v2`) to pick the cleanest motion pass without losing earlier takes.
4. **Multi-Track Audio & SRT Subtitles**:
   - Separate `audioTrackKind: 'voiceover'` (sequentially aligned per shot), `'bgm'` (auto-ducked at `0.25` & looped), and `'sfx'` (timed punctuation hits).
   - Include `subtitlesSrt` when running `opentv_stitch_video` or the `editor` node for clean comic dialogue subtitles.

## 3. Multi-Canvas & Template Organization

- Instantiate the built-in `16:9 国风赛博漫剧模板` via `opentv_instantiate_template`, or organize multi-chapter projects across tabs:
  - **Canvas 1 (`角色与世界观`)**: World bible `text`, extracted `StoryEntity` sheets, style/palette calibration.
  - **Canvas 2 (`第一集 · 分镜制作`)**: Episode 1 `director` -> panel `image` -> motion `video` (plus optional `extend`/`lipsync`/`upscale`) -> `audio` -> `editor` (`final.mp4`).
