export function extractFirstVideoUrl(raw: string): string | null {
	const match = raw.match(/https?:\/\/[^\s"'<>，。；！）】]+/i);
	if (!match) return null;
	try {
		const url = new URL(match[0]);
		return url.href.length <= 8000 ? url.href : null;
	} catch {
		return null;
	}
}
