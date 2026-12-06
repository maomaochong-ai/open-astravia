import type { InputSegment } from "./types";

/** 不含空白与引号的名字可以裸写，其余一律加引号（中文名同样安全）。 */
const BARE_SAFE = /^[^\s"]+$/;

function quoteIfNeeded(value: string): string {
	return BARE_SAFE.test(value) ? value : `"${value.replace(/"/g, "")}"`;
}

/** 单个 skill token 的文本形式；Lexical 节点的 getTextContent 直接用它。 */
export function skillTokenText(name: string): string {
	return `@skill:${quoteIfNeeded(name)}`;
}

/** 单个插件 token 的文本形式。 */
export function pluginTokenText(name: string): string {
	return `@plugin:${quoteIfNeeded(name)}`;
}

/** `@mcp:` 之后的那段：`服务名` 或 `服务名/工具名`。 */
export function connectorTokenValue(name: string, tool?: string): string {
	return tool ? `${name}/${tool}` : name;
}

/** 单个连接器 token 的文本形式：`@mcp:服务名` 或 `@mcp:服务名/工具名`。 */
export function connectorTokenText(name: string, tool?: string): string {
	return `@mcp:${quoteIfNeeded(connectorTokenValue(name, tool))}`;
}

/**
 * 路径统一成 `/` 再写入 token。
 *
 * CommonMark 会把正文里的 `\.` / `\U` 等反斜杠当转义吃掉，Windows 路径
 * （尤其含 `.astravia` 的 image-cache）经消息气泡的 markdown 渲染后会断掉，
 * 图片胶囊对不上编号表就会退化成文件名。正斜杠在 Windows 上同样可被
 * 文件系统与 astravia-file 协议识别，模型侧也更稳。
 */
export function toTokenPath(path: string): string {
	return path.replace(/\\/g, "/");
}

/** 单个文件/图片 token 的文本形式。 */
export function pathTokenText(path: string): string {
	return `@${quoteIfNeeded(toTokenPath(path))}`;
}

function segmentToText(segment: InputSegment): string {
	switch (segment.kind) {
		case "text":
			return segment.text;
		case "member":
			return `@${segment.handle}`;
		case "skill":
			return skillTokenText(segment.name);
		case "plugin":
			return pluginTokenText(segment.name);
		case "connector":
			return connectorTokenText(segment.name, segment.tool);
		case "file":
		case "image":
			return pathTokenText(segment.path);
	}
}

export interface SerializedMemberMention {
	readonly participantId: string;
	readonly handle: string;
	/** UTF-16 offsets into the serialized Markdown text. */
	readonly start: number;
	readonly end: number;
}

export interface SerializedInputSegments {
	readonly text: string;
	readonly memberMentions: readonly SerializedMemberMention[];
	/** Exact offsets and kinds for rendering without parsing the serialized text again. */
	readonly tokens: readonly SerializedInputToken[];
}

export type SerializedInputToken =
	| ({ readonly kind: "skill" | "plugin" | "connector"; readonly name: string } & SerializedInputTokenRange)
	| ({
			readonly kind: "file" | "image";
			readonly path: string;
			readonly isDirectory?: boolean;
	  } & SerializedInputTokenRange)
	| ({
			readonly kind: "member";
			readonly participantId: string;
			readonly handle: string;
	  } & SerializedInputTokenRange);

interface SerializedInputTokenRange {
	/** UTF-16 offsets into the serialized Markdown text. */
	readonly start: number;
	readonly end: number;
}

/**
 * segments → 发给模型的文本。
 * token 必须有明确的词边界才能被 parseInputSegments 还原，因此 token 与
 * 相邻 token / 正文之间按需补一个空格（`@skill:review正文` 会被误认成一个名字）。
 */
export function serializeInputSegments(segments: readonly InputSegment[]): SerializedInputSegments {
	let out = "";
	let previousKind: InputSegment["kind"] | null = null;
	const memberMentions: SerializedMemberMention[] = [];
	const tokens: SerializedInputToken[] = [];
	for (const segment of segments) {
		const piece = segmentToText(segment);
		if (piece === "") continue;
		const followsToken = previousKind !== null && previousKind !== "text";
		const needsSeparator =
			out !== "" && !/\s$/.test(out) && (segment.kind !== "text" || (followsToken && !/^\s/.test(piece)));
		if (needsSeparator) out += " ";
		const start = out.length;
		out += piece;
		if (segment.kind === "member") {
			memberMentions.push({
				participantId: segment.memberId,
				handle: segment.handle,
				start,
				end: out.length,
			});
			tokens.push({
				kind: "member",
				participantId: segment.memberId,
				handle: segment.handle,
				start,
				end: out.length,
			});
		} else if (segment.kind === "skill" || segment.kind === "plugin" || segment.kind === "connector") {
			// 连接器把工具名折进 name：气泡只拿到这一个值，`@mcp:服务/工具` 才能显示出工具。
			const name = segment.kind === "connector" ? connectorTokenValue(segment.name, segment.tool) : segment.name;
			tokens.push({ kind: segment.kind, name, start, end: out.length });
		} else if (segment.kind === "file" || segment.kind === "image") {
			tokens.push({
				kind: segment.kind,
				path: segment.path,
				...(segment.kind === "file" && segment.isDirectory ? { isDirectory: true } : {}),
				start,
				end: out.length,
			});
		}
		previousKind = segment.kind;
	}
	return { text: out, memberMentions, tokens };
}

export function segmentsToText(segments: readonly InputSegment[]): string {
	return serializeInputSegments(segments).text;
}

export function projectMemberMentionsToTrimmedText(
	source: string,
	trimmed: string,
	mentions: readonly SerializedMemberMention[],
): readonly SerializedMemberMention[] {
	const leading = source.length - source.trimStart().length;
	return mentions.flatMap((mention) => {
		const start = mention.start - leading;
		const end = mention.end - leading;
		return start >= 0 && end <= trimmed.length && trimmed.slice(start, end) === `@${mention.handle}`
			? [{ ...mention, start, end }]
			: [];
	});
}

export interface DerivedAttachment {
	kind: "file" | "directory" | "image";
	path: string;
}

/** 按出现顺序去重，供 PromptRequest.attachments 与 mentionedFiles 投影使用。 */
export function deriveAttachments(segments: readonly InputSegment[]): DerivedAttachment[] {
	const byPath = new Map<string, DerivedAttachment>();
	for (const segment of segments) {
		if (segment.kind === "image") {
			byPath.set(segment.path, { kind: "image", path: segment.path });
			continue;
		}
		if (segment.kind !== "file") continue;
		byPath.set(segment.path, {
			kind: segment.isDirectory ? "directory" : "file",
			path: segment.path,
		});
	}
	return [...byPath.values()];
}

/** 文本里引用到的 skill 名（软引用，模型自行决定是否 invoke_skill）。 */
export function deriveSkillNames(segments: readonly InputSegment[]): string[] {
	const names: string[] = [];
	for (const segment of segments) {
		if (segment.kind === "skill" && !names.includes(segment.name)) names.push(segment.name);
	}
	return names;
}
