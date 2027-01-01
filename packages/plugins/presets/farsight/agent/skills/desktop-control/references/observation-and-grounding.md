# Observation and grounding

## Evidence sources

- **Element table** — host accessibility snapshot with numbered interactive elements. Prefer `press #N` / `type #N` because refs survive small layout changes.
- **OCR text** — visible text lines with 0–1000 grid center coordinates. Use it when a label/button/message is not in the element table, and to read content from apps that expose little accessibility data. This is the primary grounding source for text-only models.
- **Screenshot** — layout and visual context when the selected model accepts images. If the model rejects images, the same task continues from element table + OCR without failing.
- **Browser snapshot** — page URL/title and numbered `@eN` interactive refs plus semantic text for built-in and managed browsers. Re-snapshot after navigation, submission, dialogs, or meaningful dynamic rendering.

## Reading across screens

1. Capture what is visible; note titles, names, message content, or values.
2. Scroll or paginate deliberately.
3. Keep earlier observations; the final answer must synthesize across screens, not only the final viewport.
4. If content repeats or the screen does not change after an action, stop repeating and try another route.

## Text-only operating mode

When no vision-capable model is selected, the loop still works through element refs, OCR text, and browser snapshots. Do not depend on pixel-level visual reasoning; use coordinates attached to OCR lines and element centers, and fall back to keyboard navigation when geometry is ambiguous.
