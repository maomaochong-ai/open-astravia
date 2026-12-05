// @vitest-environment jsdom

import { ATTACHMENT_ONLY_PROMPT_TEXT, createConversationUserMessage } from "@shared/conversation";
import { cleanup, getDefaultNormalizer, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../hooks/useSkillTokenMeta", () => ({ useSkillTokenMeta: () => vi.fn() }));
vi.mock("../../hooks/usePluginTokenMeta", () => ({ usePluginTokenMeta: () => vi.fn() }));

import { UserMessage } from "./UserMessage";

beforeAll(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			disconnect(): void {}
		},
	);
});
afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());

const capture = (id: string, note: string) => ({
	version: 1 as const,
	id,
	imagePath: `/cache/${id}.png`,
	url: "https://www.baidu.com/",
	title: "百度一下，你就知道",
	mode: "element" as const,
	width: 640,
	height: 360,
	viewport: { width: 1280, height: 720 },
	rect: { x: 0, y: 0, width: 640, height: 360 },
	note,
});

// 悬浮提示用换行分隔标题和说明；默认的空白折叠会把换行压成空格。
const exact = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

function renderSent(captures: ReturnType<typeof capture>[], text = "这个元素是什么") {
	render(
		<UserMessage
			message={{
				...createConversationUserMessage({ id: "user-capture", text }),
				browserCaptures: captures,
			}}
		/>,
	);
}

it("已发送的截图显示成气泡上方的缩略图，说明不在消息里另画卡片，点开才看到来源和说明", async () => {
	const user = userEvent.setup();
	renderSent([capture("shot", "看搜索框")]);

	// 消息正文照常在气泡里；截图只占一格缩略图，悬浮提示带标题和说明。
	expect(screen.getByText("这个元素是什么")).toBeTruthy();
	const thumbnail = screen.getByTitle("百度一下，你就知道\n看搜索框", exact);
	expect(thumbnail.querySelector("img")?.getAttribute("src")).toContain("shot.png");
	expect(screen.queryByText("看搜索框")).toBeNull();
	expect(screen.queryByRole("textbox")).toBeNull();

	await user.click(thumbnail);
	const dialog = screen.getByRole("dialog");
	expect(within(dialog).getByText("百度一下，你就知道")).toBeTruthy();
	expect(within(dialog).getByText("https://www.baidu.com/")).toBeTruthy();
	expect(within(dialog).getByText("看搜索框")).toBeTruthy();
	// 历史消息里只看不改：没有说明输入框，也没有「保存」。
	expect(within(dialog).queryByRole("textbox")).toBeNull();
	expect(within(dialog).queryByRole("button", { name: "browserCapture.save" })).toBeNull();

	await user.click(within(dialog).getByRole("button", { name: "browserCapture.close" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	await waitFor(() => expect(document.activeElement).toBe(screen.getByTitle("百度一下，你就知道\n看搜索框", exact)));
});

it("多张截图排成一排，没写说明的悬浮提示只有标题", () => {
	renderSent([capture("first", "看搜索框"), capture("second", "")]);

	const first = screen.getByTitle("百度一下，你就知道\n看搜索框", exact);
	const second = screen.getByTitle("百度一下，你就知道", exact);
	expect(first.parentElement).toBe(second.parentElement);
});

it.each([
	["刚发出（正文为空）", ""],
	["重新打开后（落盘的是替模型补的占位正文）", ATTACHMENT_ONLY_PROMPT_TEXT],
])("只发截图不写字时，%s气泡仍在、文案是「请看截图」而不是占位英文", (_case, text) => {
	renderSent([capture("only", "")], text);

	expect(screen.getByText("messageList.userMessage.seeScreenshots")).toBeTruthy();
	expect(screen.queryByText(ATTACHMENT_ONLY_PROMPT_TEXT)).toBeNull();
	expect(screen.getByTitle("百度一下，你就知道", exact)).toBeTruthy();
});
