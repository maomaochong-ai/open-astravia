/** 任务摘要标题的最大长度：概览与卡片只显示一行摘要，不展示整段工蜂简报。 */
export const SWARM_TASK_TITLE_CHARS = 80;

/** 从工蜂标题或简报首行生成任务摘要标题；过长的截断到 {@link SWARM_TASK_TITLE_CHARS}。 */
export function taskTitleFromBrief(title: string | undefined, brief: string): string {
	const line = title?.trim() || (brief.split("\n").find((candidate) => candidate.trim() !== "") ?? "").trim();
	return line.length > SWARM_TASK_TITLE_CHARS ? `${line.slice(0, SWARM_TASK_TITLE_CHARS - 1)}…` : line;
}
