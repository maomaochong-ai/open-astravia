export interface WindowBackgroundTarget {
	setBackgroundColor(color: string): void;
}

export function normalizeWindowBackgroundColor(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const color = value.trim().toLowerCase();
	return /^#[0-9a-f]{6}$/.test(color) ? color : null;
}

export function applyWindowBackgroundColor(
	target: WindowBackgroundTarget | null | undefined,
	value: unknown,
	platform: NodeJS.Platform = process.platform,
): void {
	if (platform === "darwin" || !target) return;
	const color = normalizeWindowBackgroundColor(value);
	if (!color) return;
	target.setBackgroundColor(color);
}
