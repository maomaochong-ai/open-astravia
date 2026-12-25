export interface RemakeLine {
	readonly speakerName: string;
	readonly text: string;
	readonly startSec: number;
	readonly endSec: number;
}

export interface RemakeCutToNext {
	readonly kind: "action" | "reaction";
	readonly leadOut: string;
	readonly nextFrame: string;
	readonly match: string;
}

export interface RemakeShot {
	readonly index?: number;
	readonly takeId?: string;
	readonly handoff?: "continue" | "reverse" | "reset";
	readonly timeJump?: boolean;
	readonly title: string;
	readonly sceneId: string;
	readonly characterIds: readonly string[];
	readonly durationSec: number;
	readonly camera: string;
	readonly visualPrompt: string;
	readonly motionPrompt: string;
	readonly lines: readonly RemakeLine[];
	readonly cutToNext?: RemakeCutToNext;
	readonly dialogue?: string;
}

export interface RemakeCharacter {
	readonly id: string;
	readonly name: string;
	readonly role?: string;
	readonly description?: string;
	readonly visualPrompt: string;
	readonly voiceStyle?: string;
	/** 定妆照（本地 AI 定妆或上传的 dataURL / 资源 URL）；旧记录缺省。 */
	readonly photoUrl?: string;
	/** 从本地角色库选中的条目 id（可选）。 */
	readonly libraryItemId?: string;
	/** 该角色定妆时使用的图片模型（可选；缺省跟随会话/节点默认）。 */
	readonly imageModel?: { readonly providerId: string; readonly modelId: string };
}

export interface RemakeScene {
	readonly id: string;
	readonly name: string;
	readonly description?: string;
	readonly visualPrompt: string;
}

export interface RemakePlan {
	readonly adaptedTitle: string;
	readonly logline: string;
	readonly aspectRatio: string;
	readonly characters: readonly RemakeCharacter[];
	readonly scenes: readonly RemakeScene[];
	readonly shots: readonly RemakeShot[];
	/** 题材标签（本地派生或由生成输入带回）；旧记录缺省。 */
	readonly genreTag?: string;
}

export interface RemakeIssue {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

export interface RemakeTake {
	readonly takeId: string;
	readonly sceneId: string;
	readonly handoff: RemakeShot["handoff"];
	readonly durationSec: number;
	readonly camera: string;
	readonly visualPrompt: string;
	readonly motionPrompt: string;
	readonly lines: readonly RemakeLine[];
	readonly dialogue: string;
}

export interface RemakePlanValidation {
	readonly ok: boolean;
	readonly issues: readonly RemakeIssue[];
	readonly takes: readonly RemakeTake[];
}

export const MAX_REMAKE_EPISODE_SEC = 180;

export function speechUnits(text: string): number {
	return (text.match(/[a-z]+(?:['’][a-z]+)*/gi)?.length ?? 0) * 1.6 +
		(text.replace(/[a-z]+/gi, "").match(/[\p{L}\p{N}]/gu)?.length ?? 0);
}

export function remakeDialogueText(lines: readonly RemakeLine[]): string {
	return lines.map((line) => `${line.speakerName}：${line.text}`).join("\n");
}

/** 校验单段对白的说话人、内容与时间窗（不重叠、不越界、至少 0.35s）。 */
export function remakeLineProblem(lines: readonly RemakeLine[], durationSec: number): string | undefined {
	let last = 0;
	for (const [index, line] of lines.entries()) {
		if (!line.speakerName.trim() || !line.text.trim() || /[\r\n]/.test(line.speakerName + line.text)) {
			return `第 ${index + 1} 句缺少说话人、台词或包含换行。`;
		}
		if (
			!Number.isFinite(line.startSec) ||
			!Number.isFinite(line.endSec) ||
			line.startSec < last ||
			line.endSec > durationSec ||
			line.endSec - line.startSec < 0.35
		) {
			return `第 ${index + 1} 句时间超出拍摄范围或与前句重叠。`;
		}
		last = line.endSec;
	}
	return undefined;
}

export function remakeDialogueProblem(lines: readonly RemakeLine[], durationSec: number): string | undefined {
	const issue = remakeLineProblem(lines, durationSec);
	if (issue) return issue;
	for (const [index, line] of lines.entries()) {
		if (speechUnits(line.text) > 6 * (line.endSec - line.startSec) + 1) {
			return `第 ${index + 1} 句台词过长，请缩短或延长发声时间。`;
		}
	}
	return undefined;
}

/** 解析编辑后的「角色：台词」文本并重排时间窗，保留原说话人顺序；超时则抛出可读错误。 */
export function editRemakeDialogue(dialogue: string, original: readonly RemakeLine[], durationSec: number): RemakeLine[] {
	if (!dialogue.trim()) return [];
	const rows = dialogue
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line, index) => {
			const match = /^([^:：]{1,64})[:：]\s*(.+)$/.exec(line);
			const speakerName = match?.[1].trim() || original[index]?.speakerName;
			if (!speakerName) throw new Error("请按每行“角色：台词”填写。");
			return { speakerName, text: match?.[2].trim() || line };
		});
	const timed = rows.map((row, index) => ({ ...original[index], ...row }));
	if (
		rows.length === original.length &&
		!remakeLineProblem(timed, durationSec) &&
		timed.every((line, index) => line.text === original[index]?.text || speechUnits(line.text) <= 6 * (line.endSec - line.startSec))
	) {
		return timed;
	}
	const weights = rows.map((row) => Math.max(3, speechUnits(row.text)));
	const total = weights.reduce((sum, value) => sum + value, 0);
	const window = durationSec - 0.5 - 0.15 * (rows.length - 1);
	if (total > window * 5.5) throw new Error("这段对白在当前时长内说不完，请精简台词。");
	let cursor = 0.25;
	return rows.map((row, index) => {
		const startSec = cursor;
		cursor += (window * weights[index]) / total;
		const endSec = cursor;
		cursor += 0.15;
		return { ...row, startSec: Number(startSec.toFixed(2)), endSec: Number(endSec.toFixed(2)) };
	});
}

/** 将连续同 takeId 的镜头合并成一个拍摄组；空 takeId 各自独立成组。 */
export function groupRemakeTakes(shots: readonly RemakeShot[]): RemakeTake[] {
	const groups: { shots: RemakeShot[]; takeId: string }[] = [];
	for (const [index, shot] of shots.entries()) {
		const takeId = shot.takeId?.trim();
		const previous = groups.at(-1);
		if (takeId && previous?.takeId === takeId && previous.shots.at(-1)?.sceneId === shot.sceneId && !shot.timeJump) {
			previous.shots.push(shot);
		} else {
			groups.push({ takeId: takeId || `shot-${index + 1}`, shots: [shot] });
		}
	}
	return groups.map(({ shots: group, takeId }) => {
		const first = group[0]!;
		const lines: RemakeLine[] = [];
		let offset = 0;
		for (const shot of group) {
			for (const line of shot.lines) {
				lines.push({ ...line, startSec: line.startSec + offset, endSec: line.endSec + offset });
			}
			offset += shot.durationSec;
		}
		return {
			takeId,
			sceneId: first.sceneId,
			handoff: first.handoff,
			durationSec: offset,
			camera: first.camera,
			visualPrompt: first.visualPrompt,
			motionPrompt: group.map((shot) => shot.motionPrompt).join("\n"),
			lines,
			dialogue: remakeDialogueText(lines),
		};
	});
}

/** 校验 Remake 剧本计划：ID 唯一、引用完整、单段对白可演、拍摄组时长必须来自模型可选时长。 */
export function validateRemakePlan(plan: RemakePlan, allowedDurations: readonly number[]): RemakePlanValidation {
	const issues: RemakeIssue[] = [];
	if (!plan.shots.length) issues.push({ code: "remake-shots-empty", path: "shots", message: "剧本至少需要一个镜头。" });
	const characterIds = new Set(plan.characters.map((character) => character.id));
	if (characterIds.size !== plan.characters.length) {
		issues.push({ code: "remake-character-duplicate", path: "characters", message: "角色编号重复。" });
	}
	const sceneIds = new Set(plan.scenes.map((scene) => scene.id));
	if (sceneIds.size !== plan.scenes.length) {
		issues.push({ code: "remake-scene-duplicate", path: "scenes", message: "场景编号重复。" });
	}
	for (const [index, shot] of plan.shots.entries()) {
		const path = `shots[${index}]`;
		if (!sceneIds.has(shot.sceneId)) {
			issues.push({ code: "remake-scene-missing", path, message: "镜头引用了不存在的场景。" });
		}
		if (shot.characterIds.some((id) => !characterIds.has(id))) {
			issues.push({ code: "remake-character-missing", path, message: "镜头引用了不存在的角色。" });
		}
		if (!Number.isInteger(shot.durationSec) || shot.durationSec <= 0) {
			issues.push({ code: "remake-shot-duration", path, message: "镜头时长必须为正整数秒。" });
		}
		const dialogueIssue = remakeDialogueProblem(shot.lines, shot.durationSec);
		if (dialogueIssue) issues.push({ code: "remake-dialogue-invalid", path, message: dialogueIssue });
	}
	const takes = groupRemakeTakes(plan.shots);
	for (const [index, take] of takes.entries()) {
		if (allowedDurations.length > 0 && !allowedDurations.includes(take.durationSec)) {
			issues.push({
				code: "remake-take-duration",
				path: `takes[${index}]`,
				message: `拍摄组时长 ${take.durationSec}s 不在模型可选时长 ${allowedDurations.join("/")} 内。`,
			});
		}
		const dialogueIssue = remakeDialogueProblem(take.lines, take.durationSec);
		if (dialogueIssue) issues.push({ code: "remake-take-dialogue", path: `takes[${index}]`, message: dialogueIssue });
	}
	const totalDuration = plan.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
	if (totalDuration > MAX_REMAKE_EPISODE_SEC) {
		issues.push({ code: "remake-duration-limit", path: "shots", message: `单集时长超过 ${MAX_REMAKE_EPISODE_SEC} 秒上限。` });
	}
	return { ok: issues.length === 0, issues, takes };
}

export function canConnectRemakeShots(shot: RemakeShot, next: RemakeShot | undefined, cut: RemakeCutToNext): boolean {
	return Boolean(
		next &&
			shot.sceneId &&
			shot.sceneId === next.sceneId &&
			(cut.kind === "reaction" || shot.characterIds.some((id) => next.characterIds.includes(id))),
	);
}

/** 把 cutToNext 的双镜衔接说明编译进相邻镜头提示词；不合法或跨场时自动移除衔接。 */
export function directRemakeContinuity(shots: readonly RemakeShot[]): RemakeShot[] {
	const directed: RemakeShot[] = shots.map((shot, index) => ({ ...shot, index: index + 1 }));
	for (const [index, shot] of directed.entries()) {
		const cut = shot.cutToNext;
		const next = directed[index + 1];
		if (!cut) continue;
		if (!canConnectRemakeShots(shot, next, cut)) {
			const { cutToNext: _removed, ...withoutCut } = shot;
			directed[index] = withoutCut as RemakeShot;
			continue;
		}
		const opening = `Opening composition: ${cut.nextFrame}\nAt the opening only, where visible: ${cut.match}`;
		const resume =
			cut.kind === "action"
				? "Continue the movement from this pose without restarting it."
				: "Show the visible response from this viewpoint.";
		directed[index] = {
			...shot,
			motionPrompt: `${shot.motionPrompt}\nBefore the cut: ${cut.leadOut}\nEnd pose, where visible: ${cut.match}`,
		};
		directed[index + 1] = {
			...next,
			visualPrompt: `${next.visualPrompt}\n${opening}`,
			motionPrompt: [opening, resume, next.motionPrompt].join("\n"),
		};
	}
	return directed;
}

export interface RemakeTakeReview {
	readonly takeId: string;
	readonly status: "passed" | "issues" | "unavailable";
	readonly issues: readonly { atSec: number; kind: "picture" | "motion" | "sound" | "story"; reason: string; suggestion: string }[];
}

/** 审片结果 → 最小重拍建议：只重拍有问题的镜头，空问题返回空列表。 */
export function planRemakeRetakes(
	shots: readonly { takeId: string; durationSec: number }[],
	reviews: readonly RemakeTakeReview[],
): { takeId: string; reason: string }[] {
	const durations = new Map(shots.map((shot) => [shot.takeId, shot.durationSec]));
	const retakes: { takeId: string; reason: string }[] = [];
	for (const review of reviews) {
		if (review.status !== "issues") continue;
		const duration = durations.get(review.takeId);
		const first = review.issues
			.filter((issue) => duration === undefined || (issue.atSec >= 0 && issue.atSec <= duration))
			.sort((left, right) => left.atSec - right.atSec)[0];
		if (!first) continue;
		retakes.push({ takeId: review.takeId, reason: `${first.kind}@${first.atSec}s: ${first.suggestion}` });
	}
	return retakes;
}
