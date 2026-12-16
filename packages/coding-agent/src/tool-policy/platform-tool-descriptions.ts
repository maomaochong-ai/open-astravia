export const CODING_AGENT_READ_TOOL_DESCRIPTION =
	"Read the contents of a text file, a PDF (text layer first, scanned pages fall back to OCR), or supported image (jpg, png, gif, webp). Images are sent as attachments for direct inspection by a vision-capable model; this includes reading visible text in its visual context. Prefer `read` for images whenever visual understanding is available or the request involves layout, handwriting, seals/stamps, signatures, logos, figures, color, or text whose placement matters. Text output is truncated to 2000 lines or 50KB; use offset/limit and continue until complete when the full file is needed. `SKILL.md` and Markdown files under a `skills/` directory are never auto-truncated.\n\nText output lines carry an anchor prefix `line:hash→content` (e.g. `42:h7x2→const x = 1;`). The WHOLE `42:h7x2` part is an ANCHOR for the `edit` tool's anchor mode (line number included — never pass the hash alone) — it is metadata, NOT file content. Strip the prefix when quoting file content to the user.\n\nUse this tool, not shell commands such as cat, head, tail, less, more, or sed, to read supported files. You MUST read a file before editing it with `edit`; never guess its contents.\n\nWhen NOT to use this tool:\n- Binary office documents (.docx, .doc, .xlsx, .xls, .pptx, .ppt, .odt, .ods, .odp): invoke an available skill whose advertised capability matches the file format. Use the exact skill name shown in the current available-skills list; do not invent a skill name.\n- PDF text: use `extract_text_from_pdf`; it handles both clean text layers and scanned pages.\n- PDF visual judgment (seals/stamps/盖章, signatures, handwriting, layout, logos, figures): use `render_pdf_page`, then read the returned PNG with this tool.\n- PDF manipulation (merge, split, rotate, watermark, or form filling): invoke a currently available skill that explicitly supports that operation.\n- Image OCR: use `extract_text_from_img` only when you need machine-extracted text, OCR confidence/metadata, batch text output, or when the model cannot inspect images directly. OCR does not replace visual inspection and cannot reliably represent layout, handwriting, seals, signatures, logos, or color.\n- Searching file contents: use `grep`.\n- Finding files by path pattern: use `glob`.\n- Listing directory contents: use `dir_tree`.";

export function createCodingAgentCommandToolDescription(toolName: "bash" | "shell"): string {
	// 用户可以把 shellPath 配成 Git Bash 之类的 POSIX 壳，那时这条提示必须仍然成立：
	// 模型被告诉「是 PowerShell」却进了 bash，会写出 Get-ChildItem 这种一定失败的命令。
	const platformNote =
		toolName === "shell"
			? "\n\nOn Windows this tool uses PowerShell by default. If the run fails on Windows-only PowerShell syntax, the host may be configured with a POSIX shell (such as Git Bash): use POSIX syntax then."
			: "";
	return `Execute a ${toolName} command in the current working directory. Returns stdout and stderr. Output is truncated to the last 2000 lines or 50KB; full truncated output is saved to a temporary file.

Default to foreground commands. Set \`run_in_background: true\` for servers, watchers, containers, tunnels, REPLs, or any process that runs until killed — foreground blocks the entire turn until the process exits. Do not use shell backgrounding such as \`&\`, \`nohup\`, or manual disown. Use \`task_output\` and \`task_stop\` for background work.

Use dedicated tools for file reads, edits, writes, path search, content search, directory listing, PDF extraction, image OCR, and skill invocation. Use ${toolName} for scripts, package managers, git, compilers, interpreters, pipelines, and operations without a dedicated tool.

Skill directories are read-only. Write generated output to the working directory, never into a skill directory.

Git safety: never run destructive git commands, force-push, discard working-tree changes, skip hooks, stage all files, or amend commits unless the user explicitly requests the operation. Stage specific paths only.${platformNote}`;
}
