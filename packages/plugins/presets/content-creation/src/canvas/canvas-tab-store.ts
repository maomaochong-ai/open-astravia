const CLOSED_CANVAS_TABS_PREFIX = "astravia.content.canvasClosedTabs";

function closedCanvasTabsKey(cwd: string | null | undefined): string {
	return `${CLOSED_CANVAS_TABS_PREFIX}.${cwd ?? "global"}`;
}

function readClosedCanvasTabs(cwd: string | null | undefined): string[] {
	try {
		const raw = localStorage.getItem(closedCanvasTabsKey(cwd));
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
			: [];
	} catch {
		return [];
	}
}

/** Canvas ids the user closed in the tab bar; the canvas itself stays in the project and can be reopened. */
export function closedCanvasTabIds(cwd: string | null | undefined): string[] {
	return readClosedCanvasTabs(cwd);
}

export function isCanvasTabClosed(cwd: string | null | undefined, canvasId: string): boolean {
	return readClosedCanvasTabs(cwd).includes(canvasId);
}

export function closeCanvasTab(cwd: string | null | undefined, canvasId: string): void {
	try {
		const current = readClosedCanvasTabs(cwd);
		if (current.includes(canvasId)) return;
		localStorage.setItem(closedCanvasTabsKey(cwd), JSON.stringify([...current, canvasId]));
	} catch {
		// Ignore storage failures.
	}
}

export function restoreCanvasTab(cwd: string | null | undefined, canvasId: string): void {
	try {
		const current = readClosedCanvasTabs(cwd);
		if (!current.includes(canvasId)) return;
		localStorage.setItem(
			closedCanvasTabsKey(cwd),
			JSON.stringify(current.filter((id) => id !== canvasId)),
		);
	} catch {
		// Ignore storage failures.
	}
}

/** First still-open canvas tab after closing `closingId`, or null when no other tab would remain. */
export function nextCanvasTabAfterClose(
	canvases: readonly { id: string }[],
	closedIds: readonly string[],
	closingId: string,
): string | null {
	const remaining = canvases.find(
		(candidate) => candidate.id !== closingId && !closedIds.includes(candidate.id),
	);
	return remaining?.id ?? null;
}
