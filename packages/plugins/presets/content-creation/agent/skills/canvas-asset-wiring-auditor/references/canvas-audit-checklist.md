# OpenDesign TV Canvas Pre-Flight Audit Checklist

## Edge & Mode Validation Matrix

| Target Node Mode | Required Upstream Inputs | Compatible Curated Models |
| --- | --- | --- |
| `image` (`text-to-image`) | Optional `text`/`script`/`director` | `google/nano-banana-3/text-to-image`, `openai/gpt-image-2.5-flare/text-to-image`, `bytedance/seedream-v5.0-flash/text-to-image` |
| `image` (`image-to-image`) | >= 1 `image` or attached `inputAssets` | `google/nano-banana-3/edit` |
| `image` (`upscale`) | 1 `image` | `atlascloud/image-upscaler` |
| `video` (`image-to-video`) | 1 `image` (first frame) | `minimax/h3-developer/image-to-video`, `minimax/h3/image-to-video`, `alibaba/happywan/image-to-video`, `sand-ai/magi-2/image-to-video` |
| `video` (`first-last-frame`) | 2 `image` (2nd via `targetHandle: 'end_frame'`) | `alibaba/happywan/image-to-video`, `minimax/h3-max/image-to-video`, `kwaivgi/kling-v3.0-pro/image-to-video`, `black-forest-labs/flux-3/first-last-frame-to-video` |
| `video` (`reference-to-video`) | >= 1 `image` (character/product refs) | `minimax/h3-fast/reference-to-video`, `alibaba/happywan/reference-to-video`, `sand-ai/magi-2/reference-to-video` |
| `video` (`lipsync`) | 1 `video` + 1 `audio` | `veed/lipsync`, `sync/lipsync-v3` |
| `video` (`extend`) | 1 `video` | `alibaba/happywan/video-extend`, `alibaba/wan-2.5/video-extend` |
| `video` (`upscale`) | 1 `video` | `atlascloud/video-upscaler` |
| `editor` | >= 1 `video` + optional `audio` (`voiceover`/`bgm`/`sfx`) | Deterministic local FFmpeg (`opentv_stitch_video`) |

## Node State Separation (Report Explicitly)

Distinguish clearly in every audit summary:
1. **Unconfigured / Missing Refs** — cannot run safely yet.
2. **Ready (`idle`)** — wired & valid, zero spend so far, awaiting user confirmation.
3. **In-Flight (`queued` / `running`)** — inspect via `opentv_list_jobs`.
4. **Verified Output (`completed`)** — file exists on disk and passed `opentv_inspect_media`.
