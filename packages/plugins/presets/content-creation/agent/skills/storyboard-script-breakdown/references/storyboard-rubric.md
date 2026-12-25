# Storyboard Audit Rubric

## Runtime Math Verification Checklist

1. **Per-Shot Cap**: Keep individual AI video shots between `3s` and `6s` (standard OpenDesign TV I2V default is `5s`). Split longer beats into two cuts or plan an `alibaba/happywan/video-extend` node.
2. **Double Sum Check**:
   - Sum each act's primary shots (`Act 1 + Act 2 + ...`).
   - Exclude A/B model comparison sibling branches from the final cut runtime total.
   - Compare `Primary Total` against `Target Runtime`; if `|delta| > 2s`, rebalance shot durations before delivering.
3. **Dialogue-to-Duration Fit**:
   - Chinese dialogue pace: ~3.5–4.5 characters per second. A 20-character line needs at least `5s`.
   - English dialogue pace: ~2.2–2.8 words per second. A 14-word line needs at least `5s`.
4. **Asset Dependency Tagging**:
   - Mark each shot with required character/scene/prop anchors (`[char-1]`, `[scene-alley]`) so downstream canvas wiring can verify zero missing references before spending credits.
