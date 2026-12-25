# 资源归属（Assets Attribution）

`src/assets/materials/*` 与 `src/assets/stills/*` 中的封面图与剧照移植自上游仓库
`opentv`（提交 `3f9b254a670553b89fbab492ce5c251fd03c7546`，`web/public/covers/*` 与 `web/public/stills/*`），
按 Apache License 2.0 使用，保留原版权与许可声明。对应许可全文见上游仓库根目录 `LICENSE`。

- `materials/`：8 张封面（`jpg`）及其 `webp` 版本（`ab-compare`、`cyber-changan`、`digital-lipsync`、
  `mecha-wasteland`、`midnight-call`、`neon-rain`、`twist-revenge`、`xianxia-sword`）。
- `stills/`：19 张上游 `stills/*.webp` 剧照（含 `ig-*`、`project-*` 等）。
- `samples/`：保留插件原有的 3 段示例视频。

`docs/adr/screenshots/` 中的界面截图同样来自上游 `docs/assets/**` 与 `desktop/visual/baselines/**`，
作为对齐验收参照，不参与运行时打包。
