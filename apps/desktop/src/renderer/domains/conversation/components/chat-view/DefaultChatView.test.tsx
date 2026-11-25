// @vitest-environment jsdom
//
// 这个用例只做服务端静态渲染，但组件链上的 atom 在模块加载时就会读 localStorage
// （聊天背景 / 纹理 / 装饰件的初值）。没有 DOM 环境时 atom 直接抛错，整份用例在
// 收集阶段就失败，而不是断言失败。

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DefaultChatView, ChatComposer, ChatError } from "./DefaultChatView";

const workspace = { id: "conversation:test", cwd: null, runtimeIds: [] };

vi.mock("@domains/activity-panel/components/ActivityPanel", () => ({
	ActivityPanel: () => createElement("aside", { "data-testid": "activity-panel" }),
	CurrentScenarioActivityPanel: () => createElement("aside", { "data-testid": "activity-panel" }),
}));

vi.mock("@domains/bottom-panel/components/BottomPanelHost", () => ({
	BottomPanelHost: () => createElement("section", { "data-testid": "bottom-panel" }),
}));

vi.mock("../ChatExportHost", () => ({
	ChatExportHost: () => null,
}));

describe("DefaultChatView layout", () => {
	it("keeps the activity panel outside the input column (drop is owned by InputBar card)", () => {
		const html = renderToStaticMarkup(
			<DefaultChatView messages={[]} workspace={workspace} workSurface={null}>
				<div data-testid="message-list" />
				<ChatError>Send failed</ChatError>
				<ChatComposer>
					<div data-testid="input-bar" />
				</ChatComposer>
			</DefaultChatView>,
		);

		const messageList = html.indexOf('data-testid="message-list"');
		const inputBar = html.indexOf('data-testid="input-bar"');
		const activityPanel = html.indexOf('data-testid="activity-panel"');

		expect(messageList).toBeLessThan(inputBar);
		expect(html.indexOf('role="alert"')).toBeGreaterThan(messageList);
		expect(html.indexOf('role="alert"')).toBeLessThan(inputBar);
		expect(inputBar).toBeLessThan(activityPanel);
	});

	it("底部面板住在消息列内部：排在输入框之后、活动面板之前", () => {
		const html = renderToStaticMarkup(
			<DefaultChatView messages={[]} workspace={workspace} workSurface={null}>
				<div data-testid="message-list" />
				<ChatComposer>
					<div data-testid="input-bar" />
				</ChatComposer>
			</DefaultChatView>,
		);

		const inputBar = html.indexOf('data-testid="input-bar"');
		const activityPanel = html.indexOf('data-testid="activity-panel"');
		const bottomPanel = html.indexOf('data-testid="bottom-panel"');

		// 夹在输入框与活动面板之间 = 它是消息列的最后一个子节点，宽度跟着消息列走，
		// 不会横穿到右侧活动面板底下把两列看成一块。
		expect(bottomPanel).toBeGreaterThan(inputBar);
		expect(bottomPanel).toBeLessThan(activityPanel);
	});

	it("can compose a read-only feed without mounting a composer", () => {
		const html = renderToStaticMarkup(
			<DefaultChatView messages={[]} workspace={workspace} workSurface={null}>
				<div data-testid="read-only-feed" />
			</DefaultChatView>,
		);

		expect(html).toContain('data-testid="read-only-feed"');
		expect(html).not.toContain('data-testid="input-bar"');
	});
});
