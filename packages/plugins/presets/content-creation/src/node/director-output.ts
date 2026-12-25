import type { ContentScriptShot } from "../project/types";

export interface DirectorOutputLabels {
	readonly title: string;
	readonly scene: string;
	readonly camera: string;
	readonly visual: string;
	readonly dialogue: string;
}

const DEFAULT_LABELS: DirectorOutputLabels = {
	title: "分镜标题",
	scene: "场景",
	camera: "镜头",
	visual: "画面",
	dialogue: "台词",
};

/**
 * Formats adapted director shots into the text result exposed to downstream
 * text consumers (`node.data.outputText`).
 */
export function formatDirectorOutputText(
	shots: readonly ContentScriptShot[],
	options: { title?: string; labels?: DirectorOutputLabels; separator?: string } = {},
): string {
	if (shots.length === 0) return "";
	const labels = options.labels ?? DEFAULT_LABELS;
	const separator = options.separator ?? "：";
	const lines: string[] = [];
	const title = options.title?.trim();
	if (title) lines.push(`${labels.title}${separator}${title}`);
	for (const shot of shots) {
		const header = [
			`${shot.index}. ${shot.title}`.trim(),
			shot.durationSec > 0 ? `${shot.durationSec}s` : undefined,
		]
			.filter(Boolean)
			.join(" · ");
		lines.push(header);
		if (shot.scene.trim()) lines.push(`${labels.scene}${separator}${shot.scene.trim()}`);
		if (shot.camera?.trim()) lines.push(`${labels.camera}${separator}${shot.camera.trim()}`);
		if (shot.visualPrompt.trim()) lines.push(`${labels.visual}${separator}${shot.visualPrompt.trim()}`);
		if (shot.dialogue?.trim()) lines.push(`${labels.dialogue}${separator}${shot.dialogue.trim()}`);
		lines.push("");
	}
	return lines.join("\n").trim();
}
