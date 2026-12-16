const HEX_COLOR_PATTERN = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_PATTERN = /^rgba?\(([^()]*)\)$/i;

function clampByte(value: number): string {
	return Math.max(0, Math.min(255, Math.round(value)))
		.toString(16)
		.padStart(2, "0");
}

function parseRgbChannel(token: string): number | null {
	const trimmed = token.trim();
	if (!trimmed) return null;
	if (trimmed.endsWith("%")) {
		const percent = Number(trimmed.slice(0, -1));
		return Number.isFinite(percent) ? (percent / 100) * 255 : null;
	}
	const numeric = Number(trimmed);
	return Number.isFinite(numeric) ? numeric : null;
}

function parseAlpha(token: string): number | null {
	const trimmed = token.trim();
	if (!trimmed) return null;
	const isPercent = trimmed.endsWith("%");
	const numeric = Number(isPercent ? trimmed.slice(0, -1) : trimmed);
	if (!Number.isFinite(numeric)) return null;
	const alpha = isPercent ? numeric / 100 : numeric;
	return alpha >= 0 && alpha <= 1 ? alpha : null;
}

/** 把主题 token 里常见的 CSS 颜色转成 Electron 可用的不透明 `#rrggbb`；透明色或无法解析时返回 null。 */
export function cssColorToHex(value: string | null | undefined): string | null {
	if (typeof value !== "string") return null;
	const input = value.trim();

	const hexMatch = HEX_COLOR_PATTERN.exec(input);
	if (hexMatch) {
		const digits = hexMatch[1] ?? "";
		if (digits.length === 3) {
			return `#${digits
				.toLowerCase()
				.split("")
				.map((digit) => `${digit}${digit}`)
				.join("")}`;
		}
		if (digits.length === 6) return `#${digits.toLowerCase()}`;
		if (digits.length === 4) {
			const alpha = Number.parseInt(digits[3] ?? "", 16);
			if (alpha !== 0xff) return null;
			return `#${digits
				.slice(0, 3)
				.toLowerCase()
				.split("")
				.map((digit) => `${digit}${digit}`)
				.join("")}`;
		}
		const alpha = Number.parseInt(digits.slice(6), 16);
		return alpha === 0xff ? `#${digits.slice(0, 6).toLowerCase()}` : null;
	}

	const rgbMatch = RGB_COLOR_PATTERN.exec(input);
	if (!rgbMatch) return null;
	const inner = rgbMatch[1] ?? "";
	const slashParts = inner.split("/");
	if (slashParts.length > 2) return null;

	const colorPart = slashParts[0]?.trim() ?? "";
	if (!colorPart) return null;
	const commaSyntax = colorPart.includes(",");
	const channels = commaSyntax ? colorPart.split(",").map((token) => token.trim()) : colorPart.split(/\s+/);
	let alphaToken = slashParts[1]?.trim();

	if (slashParts.length === 2) {
		if (!alphaToken) return null;
	} else if (commaSyntax && channels.length === 4) {
		const popped = channels.pop();
		if (popped === undefined) return null;
		alphaToken = popped;
	}
	if (channels.length !== 3) return null;

	if (alphaToken !== undefined) {
		const alpha = parseAlpha(alphaToken);
		if (alpha === null || alpha !== 1) return null;
	}

	const parsedChannels = channels.map(parseRgbChannel);
	if (parsedChannels.some((channel) => channel === null)) return null;
	return `#${parsedChannels.map((channel) => clampByte(channel as number)).join("")}`;
}

function resolveCssColor(value: string): string | null {
	const direct = cssColorToHex(value);
	if (direct) return direct;
	if (typeof document === "undefined") return null;

	const host = document.body ?? document.documentElement;
	if (!host) return null;
	const probe = document.createElement("span");
	probe.style.position = "fixed";
	probe.style.visibility = "hidden";
	probe.style.pointerEvents = "none";
	probe.style.color = value;
	if (!probe.style.color) return null;
	host.appendChild(probe);
	try {
		const computed = document.defaultView?.getComputedStyle(probe).color ?? "";
		return cssColorToHex(computed);
	} finally {
		probe.remove();
	}
}

let lastReportedColor: string | null = null;

/** 把当前生效的背景色同步给主进程窗口，避免拖拽缩放时新露出的区域闪出默认黑/白边。 */
export function syncWindowBackground(value: string | undefined): void {
	if (!value) return;
	const color = resolveCssColor(value);
	if (!color || color === lastReportedColor) return;
	const setBackgroundColor = window.astravia?.window?.setBackgroundColor;
	if (typeof setBackgroundColor !== "function") return;

	lastReportedColor = color;
	try {
		void Promise.resolve(setBackgroundColor(color)).catch(() => {
			if (lastReportedColor === color) lastReportedColor = null;
		});
	} catch {
		if (lastReportedColor === color) lastReportedColor = null;
	}
}
