import type { PluginContext, PluginDynamicSystemPromptOperation } from "@astravia-org/plugin-sdk";
import { getCanvasController } from "../canvas/design-runtime";
import { SCREENSHOT_TOOL_NAME } from "../cards/screenshot-card";
import { hasDesignInWorkspace } from "./design-presence";

/**
 * 只有在一份 `.astd` 设计的语境里才成立的工具。
 *
 * `astravia_design_create` 不在其中：它是进入这个语境的入口，任何会话都得看得见。
 */
export const DESIGN_ONLY_TOOLS = [
	SCREENSHOT_TOOL_NAME,
	"astravia_design_status",
	"astravia_design_install",
	"astravia_design_notes",
	"astravia_design_history",
	"astravia_design_restore",
	"astravia_design_export",
	"astravia_design_direction",
	"astravia_design_assets",
] as const;

/**
 * 这一轮该不该开闸：这个项目的画布开着，或者 cwd 里确实有设计稿。
 *
 * 画布只代表它自己那个项目：别的项目里开着画布，不该让这边纯代码仓库的会话也冒出设计工具。
 */
export async function designToolsActive(ctx: Pick<PluginContext, "fs">, cwd: string): Promise<boolean> {
	if (getCanvasController()?.cwd === cwd) return true;
	return await hasDesignInWorkspace(ctx.fs, cwd);
}

/**
 * 设计工具的可见性闸门。
 *
 * 这些工具的描述里都写了反向触发段，但描述只是软约束：`astravia_design_notes` 尤其容易被
 * skill 里「收尾再查一次备注」的收口规则带出来，于是用户在普通代码仓库里改前端页面，
 * 每一轮结尾都会多一次注定报错的调用。工具表本身才是硬边界——没有设计稿的会话里
 * 让它们根本不出现，比再写一遍「不要在这种情况下调用」有效。
 *
 * 每轮都显式给出两个方向的开关：效果在一个 turn 内是累积重放的，同一轮里
 * `astravia_design_create` 刚建完设计时，必须靠下一次 enable 把先前的 disable 顶掉。
 */
export function registerToolGate(ctx: PluginContext): void {
	ctx.agent.registerSystemPromptProvider({
		id: "astravia-design-tool-gate",
		handler: async ({ session }): Promise<PluginDynamicSystemPromptOperation[]> => {
			const enabled = await designToolsActive(ctx, session.cwd);
			return DESIGN_ONLY_TOOLS.map((toolName) => ({ type: "setToolEnabled", toolName, enabled }));
		},
	});
	// 八荣八耻对任何 agent 生效：不选「设计师」、用默认 agent 做设计的人是大多数。
	// 只在设计语境里注入，普通写代码的会话不为它多花上下文。
	ctx.agent.registerSystemPromptProvider({
		id: "astravia-design-core-principles",
		handler: async ({ session }): Promise<PluginDynamicSystemPromptOperation[]> => {
			if (!(await designToolsActive(ctx, session.cwd))) return [];
			const { corePrinciplesBlock } = await import("../creed");
			return [{ type: "addBlock", block: { id: "plugin.astravia-ui-design.core-principles", content: corePrinciplesBlock() } }];
		},
	});
}
