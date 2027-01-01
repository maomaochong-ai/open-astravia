export const MAX_PREVIEW_LENGTH = 256_000;
export const MARKDOWN_PREVIEW_FRAME_NAME = "astravia-markdown-preview";

export interface PreviewDocumentOptions {
	scripts?: boolean;
	theme?: "light" | "dark";
}

export const previewThemeSurfaces = {
	light: { background: "#ffffff", foreground: "#0b0c0e", colorScheme: "light" },
	dark: { background: "#0f1115", foreground: "#f4f5f6", colorScheme: "dark" },
} as const;

/**
 * No same-origin, popups, forms, downloads, navigation of ancestors or host bridge.
 * Inline scripts stay opt-in and run in an opaque-origin sandbox with network, frames and
 * workers still blocked; external resources never load. The default document surface follows
 * the host theme while page CSS can still override it.
 */
export function createPreviewDocument(source: string, options: PreviewDocumentOptions = {}): string {
	const scripts = options.scripts === true;
	const surface = previewThemeSurfaces[options.theme === "dark" ? "dark" : "light"];
	const policy = [
		"default-src 'none'",
		`script-src ${scripts ? "'unsafe-inline'" : "'none'"}`,
		"style-src 'unsafe-inline'",
		"img-src data: blob:",
		"font-src data:",
		"connect-src 'none'",
		"frame-src 'none'",
		"worker-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
	].join("; ");
	// The trusted outer frame also restricts child navigation. A child's own CSP alone
	// cannot prevent scripts assigning location or a meta refresh from navigating itself.
	const document = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${surface.colorScheme}"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><style>html{background:${surface.background};color:${surface.foreground};color-scheme:${surface.colorScheme}}</style>${source}`;
	const escaped = document
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
	const outerPolicy = policy.replace("frame-src 'none'", "frame-src about:");
	const sandbox = scripts ? ' sandbox="allow-scripts"' : ' sandbox=""';
	return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${outerPolicy}"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}html,body{background:${surface.background}}body{overflow:hidden;color-scheme:${surface.colorScheme}}</style><iframe title="HTML"${sandbox} referrerpolicy="no-referrer" srcdoc="${escaped}"></iframe>`;
}

/**
 * Mermaid 输出 `width="100%"` 且不写高度。当作 `<img>` 用时这样的 SVG 没有固有尺寸，
 * 浏览器会把它装进 300×150 的默认框；改成 viewBox 尺寸后图就按实际大小铺开。
 */
export function withIntrinsicSize(source: string): string {
	return source.replace(/<svg\b([^>]*)>/i, (tag: string, attributes: string) => {
		const width = /\swidth\s*=\s*["']([^"']*)["']/i.exec(attributes)?.[1]?.trim();
		if (width && !width.endsWith("%")) return tag;
		const box = /\sviewBox\s*=\s*["']([^"']*)["']/i
			.exec(attributes)?.[1]
			?.trim()
			.split(/[\s,]+/)
			.map(Number);
		const [, , w = 0, h = 0] = box ?? [];
		if (box?.length !== 4 || !(w > 0) || !(h > 0)) return tag;
		const rest = attributes
			.replace(/\s(?:width|height)\s*=\s*(["'])[^"']*\1/gi, "")
			.replace(/max-width\s*:\s*[^;"']*;?\s*/i, "");
		return `<svg${rest} width="${w}" height="${h}">`;
	});
}

/** 给 SVG 根节点铺底色：放大、复制或另存到深色背景上时，图才不会糊成一片。 */
export function withBackground(source: string, color: string): string {
	return source.replace(/<svg\b([^>]*)>/i, (_tag: string, attributes: string) => {
		const style = /\sstyle\s*=\s*(["'])([^"']*)\1/i.exec(attributes);
		if (!style) return `<svg${attributes} style="background-color: ${color};">`;
		const rest = (style[2] ?? "").replace(/background(?:-color)?\s*:\s*[^;]*;?\s*/gi, "").trim();
		const merged = `${rest}${rest && !rest.endsWith(";") ? ";" : ""}${rest ? " " : ""}background-color: ${color};`;
		return `<svg${attributes.replace(style[0], ` style="${merged}"`)}>`;
	});
}

export function svgImageSource(source: string): string | null {
	if (source.length > MAX_PREVIEW_LENGTH) return null;
	// SVG image mode disables scripts and external resources, unlike inserting SVG into the host DOM.
	const image = source.replace(/<svg\b([^>]*)>/i, (tag: string, attributes: string) =>
		/\bxmlns\s*=/.test(attributes) ? tag : `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>`,
	);
	try {
		return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(image)}`;
	} catch {
		// A partial UTF-16 pair in a streamed/model-supplied string must not crash the message tree.
		return null;
	}
}
