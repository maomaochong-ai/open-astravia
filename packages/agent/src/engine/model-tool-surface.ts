import type { RuntimeToolDefinition } from "./types.js";

/**
 * 交给模型（provider 的 `tools` 字段）的工具表。
 *
 * `unlisted` 的工具只保留在执行分派里：它们不占每次请求的 tool 定义（按需加载的全部收益
 * 就在这里），但模型叫得出名字时仍然能跑。见 ADR-0208。
 */
export function toolsAdvertisedToModel(tools: readonly RuntimeToolDefinition[]): readonly RuntimeToolDefinition[] {
	return tools.filter((tool) => tool.unlisted !== true);
}
