import { describe, expect, it } from "vitest";
import { SWARM_TASK_TITLE_CHARS, taskTitleFromBrief } from "../src/task-title.js";

describe("taskTitleFromBrief", () => {
	it("uses an explicit worker title when present", () => {
		expect(taskTitleFromBrief(" 调研插件协议 ", "很长的简报\n第二行")).toBe("调研插件协议");
	});

	it("falls back to the first non-empty line of the brief", () => {
		expect(taskTitleFromBrief(undefined, "\n  调研插件协议\n更多细节")).toBe("调研插件协议");
	});

	it("truncates a long line to the title budget", () => {
		const long = "a".repeat(SWARM_TASK_TITLE_CHARS + 20);
		const title = taskTitleFromBrief(undefined, long);
		expect(title).toHaveLength(SWARM_TASK_TITLE_CHARS);
		expect(title.endsWith("…")).toBe(true);
	});
});
