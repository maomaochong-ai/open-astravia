/**
 * 输入框与用户气泡共用的「文本流 + 行内 token」表示。
 *
 * 文本形态（发给模型、也是会话里持久化的那份）：
 * - skill 软引用：`@skill:名字`（名字含空白或引号时 `@skill:"名字"`）
 * - 插件软引用：`@plugin:slug`（插件是能力包，不是一个技能）
 * - 连接器（内置 MCP）软引用：`@mcp:名字`
 * - 文件 / 目录 / 图片：`@/abs/path`（含空白时 `@"/abs/path"`）
 *
 * 连接器刻意不用裸 `@notion`：那样无法与手敲的 `@某个词` 区分——文件 token 靠
 * 「是不是绝对路径」判定，而连接器名不是路径，只能靠命名空间前缀消歧。
 */

export type InputSegment =
	| { kind: "text"; text: string }
	| {
			kind: "member";
			memberId: string;
			handle: string;
			label: string;
			avatar?: string;
			meta?: string;
	  }
	| { kind: "skill"; name: string; alias?: string; icon?: string }
	/**
	 * 插件引用。插件本身不产出文本，但「用这个包干活」是明确意图：
	 * 插入后模型看到 `@plugin:slug`，由它按需调用该插件提供的工具。
	 */
	| { kind: "plugin"; name: string; label?: string; icon?: string }
	| {
			kind: "connector";
			/** mcp.json 里的服务名。 */
			name: string;
			/** 只引用该服务的某个工具时才有；缺省表示整个服务。 */
			tool?: string;
			label?: string;
			iconUrl?: string;
	  }
	| { kind: "file"; path: string; isDirectory?: boolean }
	| { kind: "image"; path: string };

/** 旧会话里以行首前缀承载的结构化引用（`/skill:name`）。 */
export interface LegacyPromptRef {
	kind: "skill";
	name: string;
}

export interface ParsedInput {
	segments: InputSegment[];
	/** 仅旧格式会产出；新格式的 skill 走 segments。 */
	legacyRef: LegacyPromptRef | null;
}
