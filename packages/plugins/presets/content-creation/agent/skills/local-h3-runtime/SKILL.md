---
name: local-h3-runtime
description: Configure and plan local H3 video generation (h3-ncnn-vulkan) without cloud credentials. Use for 本地 H3, 本地视频生成, h3-ncnn, 尺寸/帧数规划, first-last-frame (fl2va) and reference-to-video (ref2va) CLI planning.
---

# Local H3 runtime

Use the `h3` operation through `content_creation_execute`.

1. Call `h3.describe` to get the local model descriptor (modes, aspect ratios, durations, resolutions).
2. Call `h3.plan` with runtime config (binary path, model directory, optional LoRA/VRAM/steps) and the generation input. The result selects t2va/fl2va/ref2va, computes 32-aligned dimensions and frames, and returns the h3-ncnn CLI args.
3. Call `h3.execute` with the project cwd, runtime config and input to launch the declared `h3-ncnn-vulkan` command through the host process capability. The action only succeeds when the host exits cleanly and the output file exists; if command permission is not granted yet, report that instead of claiming a video was generated.
4. Keep model weights and binaries out of the plugin storage; reference paths configured by the user.
