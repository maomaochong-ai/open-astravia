// @vitest-environment jsdom
import type { Usage } from "@astravia/ai";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

class TestResizeObserver implements ResizeObserver {
	disconnect(): void {}
	observe(): void {}
	unobserve(): void {}
}

vi.stubGlobal("ResizeObserver", TestResizeObserver);

const labels: Record<string, string> = {
	"messageList.tokenUsage.trigger": "查看 Token 用量",
	"messageList.tokenUsage.close": "关闭",
	"messageList.tokenUsage.sessionTitle": "会话 Token",
	"messageList.tokenUsage.messageTitle": "当前消息 Token",
	"messageList.tokenUsage.scopeLabel": "Token 统计范围",
	"messageList.tokenUsage.session": "会话总计",
	"messageList.tokenUsage.message": "当前消息",
	"messageList.tokenUsage.total": "总计",
	"messageList.tokenUsage.prompt": "Prompt Token",
	"messageList.tokenUsage.cost": "估算花费",
	"messageList.tokenUsage.costHint": "按模型配置的单价估算，未配置单价的调用不计入",
	"messageList.tokenUsage.uncachedInput": "输入",
	"messageList.tokenUsage.output": "输出",
	"messageList.tokenUsage.cacheRead": "缓存命中",
	"messageList.tokenUsage.cacheWrite": "缓存写入",
	"messageList.tokenUsage.cacheHitRate": "缓存命中率",
	"messageList.tokenUsage.moreParameters": "更多参数",
	"messageList.tokenUsage.readCoverage": "读取观测覆盖率",
	"messageList.tokenUsage.writeCoverage": "写入观测覆盖率",
	"messageList.tokenUsage.readOnlyReporting": "未上报（只读）",
	"messageList.tokenUsage.diagnosticCoverage": "前缀诊断覆盖",
	"messageList.tokenUsage.stableSystemChars": "稳定系统提示词字符",
	"messageList.tokenUsage.volatileSystemChars": "动态系统提示词字符",
	"messageList.tokenUsage.historyMessages": "前缀历史消息",
	"messageList.tokenUsage.toolCount": "工具数量",
	"messageList.tokenUsage.prefixStatus": "稳定前缀状态",
	"messageList.tokenUsage.changedSegments": "变化部分",
	"messageList.tokenUsage.changedPromptBlocks": "变化提示词块",
	"messageList.tokenUsage.changedTools": "变化工具",
	"messageList.tokenUsage.changeKinds.added": "新增",
	"messageList.tokenUsage.changeKinds.removed": "删除",
	"messageList.tokenUsage.changeKinds.changed": "内容变化",
	"messageList.tokenUsage.changeKinds.reordered": "顺序变化",
	"messageList.tokenUsage.segmentSeparator": "、",
	"messageList.tokenUsage.prefixStatuses.initial": "首次诊断",
	"messageList.tokenUsage.prefixStatuses.extended": "连续扩展",
	"messageList.tokenUsage.prefixStatuses.changed": "前缀已改变",
	"messageList.tokenUsage.prefixStatuses.unknown": "历史版本不可比较",
	"messageList.tokenUsage.prefixSegments.stableSystem": "稳定系统提示词",
	"messageList.tokenUsage.prefixSegments.volatileSystem": "动态系统提示词",
	"messageList.tokenUsage.prefixSegments.tools": "工具定义",
	"messageList.tokenUsage.prefixSegments.messages": "历史消息",
	"messageList.tokenUsage.prefixHash": "请求前缀指纹",
	"messageList.tokenUsage.unavailable": "未上报",
};

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { count?: number; id?: string; change?: string }) => {
			if (key === "messageList.tokenUsage.modelCalls") return `${values?.count} 次模型调用`;
			if (key === "messageList.tokenUsage.definitionChange") return `${values?.id}（${values?.change}）`;
			return labels[key] ?? key;
		},
		i18n: { language: "zh-CN", resolvedLanguage: "zh-CN" },
	}),
}));

import { MessageTokenUsage } from "./MessageTokenUsage";

describe("MessageTokenUsage", () => {
	it("opens the usage panel on click and keeps developer diagnostics collapsed", async () => {
		const user = userEvent.setup();
		render(
			<MessageTokenUsage
				usages={[
					usage({
						input: 20,
						output: 10,
						cacheRead: 70,
						cacheWrite: 10,
						cacheUsageReporting: "read-write",
					}),
					usage({
						input: 50,
						output: 20,
						cacheRead: 50,
						cacheUsageReporting: "read-only",
						promptCache: promptCacheDiagnostics(),
					}),
				]}
			/>,
		);

		const trigger = screen.getByRole("button", { name: "查看 Token 用量" });
		await user.hover(trigger);
		expect(screen.queryByRole("dialog")).toBeNull();

		await user.click(trigger);
		const panel = await screen.findByRole("dialog");
		expect(within(panel).getByText("会话 Token")).toBeTruthy();
		expect(within(panel).getByRole("button", { name: "会话总计" }).getAttribute("aria-pressed")).toBe("true");
		expect(within(panel).getByText("2 次模型调用")).toBeTruthy();
		expect(within(panel).getByText("230")).toBeTruthy();
		expect(within(panel).getByText("60%")).toBeTruthy();
		expect(within(panel).queryByText("前缀诊断覆盖")).toBeNull();
		expect(within(panel).queryByText("读取观测覆盖率")).toBeNull();
		expect(within(panel).queryByText("pc1:1234567890abcdef")).toBeNull();

		await user.click(within(panel).getByRole("button", { name: "更多参数" }));
		expect(within(panel).getByText("读取观测覆盖率")).toBeTruthy();
		expect(within(panel).getByText("100%")).toBeTruthy();
		expect(within(panel).getByText("50%")).toBeTruthy();
		expect(within(panel).getByText("前缀诊断覆盖")).toBeTruthy();
		expect(within(panel).getByText("1/2")).toBeTruthy();
		expect(within(panel).getByText("pc1:1234567890abcdef")).toBeTruthy();
		expect(within(panel).getByText("连续扩展")).toBeTruthy();
		expect(within(panel).getByText("动态系统提示词")).toBeTruthy();
		expect(within(panel).getByText("变化提示词块")).toBeTruthy();
		expect(within(panel).getByText("plugin.router（内容变化）")).toBeTruthy();
		expect(within(panel).getByText("变化工具")).toBeTruthy();
		expect(within(panel).getByText("todo_write（新增）、read（内容变化）")).toBeTruthy();
	});

	it("defaults to the session total and switches to the current message usage", async () => {
		const user = userEvent.setup();
		const currentMessageUsages = [usage({ input: 20, output: 10 })];
		const sessionUsages = [...currentMessageUsages, usage({ input: 100, output: 70 })];
		render(<MessageTokenUsage usages={currentMessageUsages} sessionUsages={sessionUsages} />);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		expect(within(panel).getByText("会话 Token")).toBeTruthy();
		expect(within(panel).getByText("200")).toBeTruthy();
		expect(within(panel).getByText("2 次模型调用")).toBeTruthy();

		await user.click(within(panel).getByRole("button", { name: "当前消息" }));
		expect(within(panel).getByText("当前消息 Token")).toBeTruthy();
		expect(within(panel).getByText("30")).toBeTruthy();
		expect(within(panel).getByText("1 次模型调用")).toBeTruthy();
		expect(within(panel).getByRole("button", { name: "当前消息" }).getAttribute("aria-pressed")).toBe("true");
	});

	it("explains that write metrics are unavailable for read-only providers", async () => {
		const user = userEvent.setup();
		render(
			<MessageTokenUsage
				usages={[usage({ input: 20, output: 2, cacheRead: 80, cacheUsageReporting: "read-only" })]}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		await user.click(within(panel).getByRole("button", { name: "更多参数" }));
		expect(within(panel).getByText("未上报（只读）")).toBeTruthy();
	});

	it("abbreviates large token counts with K and M units", async () => {
		const user = userEvent.setup();
		render(
			<MessageTokenUsage
				usages={[usage({ input: 1500, output: 2_400_000, cacheRead: 12_000, cacheWrite: 999 })]}
			/>,
		);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		// 总计与「输出」都落在 2.4M。
		expect(within(panel).getAllByText("2.4M")).toHaveLength(2);
		expect(within(panel).getByText("1.5K")).toBeTruthy();
		expect(within(panel).getByText("12K")).toBeTruthy();
		expect(within(panel).getByText("999")).toBeTruthy();
	});

	it("shows a placeholder instead of a zero token count", async () => {
		const user = userEvent.setup();
		render(<MessageTokenUsage usages={[usage({ input: 40, output: 10 })]} />);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		// 缓存读取与缓存写入均为 0。
		expect(within(panel).getAllByText("--")).toHaveLength(2);
	});

	it("opens on a stage named by the scope title and closes with the round button", async () => {
		const user = userEvent.setup();
		render(<MessageTokenUsage usages={[usage({ input: 40, output: 10 })]} />);

		const trigger = screen.getByRole("button", { name: "查看 Token 用量" });
		await user.click(trigger);
		expect(await screen.findByRole("dialog", { name: "会话 Token" })).toBeTruthy();

		await user.click(screen.getByRole("button", { name: "关闭" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.activeElement).toBe(trigger);
	});

	it("shows the estimated cost per segment and switches with the scope", async () => {
		const user = userEvent.setup();
		const currentMessage = [pricedUsage({ input: 0.001, output: 0.0025, cacheRead: 0, cacheWrite: 0.0005 })];
		const session = [
			...currentMessage,
			pricedUsage({ input: 0.01, output: 0.02, cacheRead: 0.003, cacheWrite: 0 }),
		];
		render(<MessageTokenUsage usages={currentMessage} sessionUsages={session} />);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		expect(within(panel).getByText("估算花费 $0.0370")).toBeTruthy();
		expect(within(panel).getByText("估算花费 $0.0370").getAttribute("title")).toBe(
			"按模型配置的单价估算，未配置单价的调用不计入",
		);
		expect(within(panel).getByText("$0.0110")).toBeTruthy();
		expect(within(panel).getByText("$0.0030")).toBeTruthy();
		expect(within(panel).getByText("$0.0005")).toBeTruthy();
		expect(within(panel).getByText("$0.0225")).toBeTruthy();

		await user.click(within(panel).getByRole("button", { name: "当前消息" }));
		expect(within(panel).getByText("估算花费 $0.0040")).toBeTruthy();
		expect(within(panel).getByText("$0.0010")).toBeTruthy();
		expect(within(panel).getByText("$0.0025")).toBeTruthy();
		// 当前消息没有缓存命中的花费，该段不显示金额。
		expect(within(panel).queryByText("$0.0030")).toBeNull();
	});

	it("shows no amount when no call has a price", async () => {
		const user = userEvent.setup();
		render(<MessageTokenUsage usages={[usage({ input: 40, output: 10 })]} />);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		expect(within(panel).queryByText(/估算花费/)).toBeNull();
		expect(within(panel).queryByText(/\$/)).toBeNull();
	});

	it("tolerates old persisted usages without a cost field", async () => {
		const user = userEvent.setup();
		const legacy = { ...usage({ input: 40, output: 10 }), cost: undefined } as unknown as Usage;
		render(<MessageTokenUsage usages={[legacy]} />);

		await user.click(screen.getByRole("button", { name: "查看 Token 用量" }));
		const panel = await screen.findByRole("dialog");
		expect(within(panel).queryByText(/估算花费/)).toBeNull();
	});

	it("renders nothing when a historical message has no usage", () => {
		const { container } = render(<MessageTokenUsage usages={[]} />);
		expect(container.childElementCount).toBe(0);
	});
});

function usage(overrides: Partial<Usage>): Usage {
	const input = overrides.input ?? 0;
	const output = overrides.output ?? 0;
	const cacheRead = overrides.cacheRead ?? 0;
	const cacheWrite = overrides.cacheWrite ?? 0;
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: input + output + cacheRead + cacheWrite,
		cacheUsageReporting: overrides.cacheUsageReporting,
		promptCache: overrides.promptCache,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function pricedUsage(cost: Omit<Usage["cost"], "total">): Usage {
	return {
		...usage({ input: 100, output: 50, cacheRead: 100, cacheWrite: 10 }),
		cost: { ...cost, total: cost.input + cost.output + cost.cacheRead + cost.cacheWrite },
	};
}

function promptCacheDiagnostics(): NonNullable<Usage["promptCache"]> {
	return {
		cachePrefixHash: "pc1:1234567890abcdef",
		stableSystemPromptHash: "pc1:stable",
		volatileSystemPromptHash: "pc1:volatile",
		toolsHash: "pc1:tools",
		historyPrefixHash: "pc1:history",
		requestMessagesHash: "pc1:request-messages",
		requestMessageCount: 5,
		prefixStatus: "extended",
		changedSegments: ["volatile-system"],
		changedSystemPromptBlocks: [{ id: "plugin.router", change: "changed" }],
		changedTools: [
			{ id: "todo_write", change: "added" },
			{ id: "read", change: "changed" },
		],
		stableSystemPromptLength: 120,
		volatileSystemPromptLength: 20,
		historyPrefixMessages: 4,
		toolCount: 3,
	};
}
