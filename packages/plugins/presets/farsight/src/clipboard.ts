/** 复制纯文本：优先 Clipboard API，受限/无权限时回退到临时 textarea。 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
	const value = text.trim();
	if (!value) return false;
	try {
		if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(value);
			return true;
		}
	} catch {
		// 继续走兼容回退。
	}
	try {
		if (typeof document === "undefined") return false;
		const textarea = document.createElement("textarea");
		textarea.value = value;
		textarea.setAttribute("readonly", "");
		textarea.style.position = "fixed";
		textarea.style.left = "-9999px";
		textarea.style.top = "0";
		document.body.appendChild(textarea);
		textarea.select();
		const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
		textarea.remove();
		return ok;
	} catch {
		return false;
	}
}
