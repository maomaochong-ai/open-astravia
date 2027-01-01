# Follow-up and output

## Continuing after a summary

When the user speaks or types again after a summary, the host carries forward the previous goal, answer, observations, target window, and browser context.

- **Text-only follow-up** (expand, rewrite, translate, save/export Markdown, answer another question from the same findings): answer directly from the carried context; do not re-open the app.
- **UI follow-up** (open another chat/page, scroll further, click a new item, search something else): continue from the inherited target/browser context and merge new observations with the earlier ones.
- A follow-up should not discard the earlier answer or force the entire task to restart.

## Choosing the answer structure

- The model decides structure from the actual findings. Never apply a fixed app-specific template.
- If the user asked for Markdown (`.md`, `markdown`, “md”, “整理成文档”), produce clean Markdown with headings/lists chosen to fit the content. If some content was not observed, say so explicitly.
- Otherwise answer concisely in the user's language; use Markdown only if it improves clarity.

## Saving Markdown

- If the request names a file (for example `report.md`), use that name.
- Otherwise the host derives the filename from the document's title/heading, falling back to a generic summary name.
- The file is written into the active workspace and the reply includes the saved path.
