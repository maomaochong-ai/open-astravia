// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { createConversationUserMessage } from "@shared/conversation";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { UserMessage } from "./UserMessage";

/**
 * 侧边操作（编辑 / 分支 / 复制）要跟文字气泡对齐，而不是被气泡上方的图片、
 * App shot 或文件徽标一起拉高。这决定了它们挂在气泡自身的包裹层里，
 * 还是退回按整条消息居中——两种排布都可以，但必须跟在气泡的存在与否上。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../../hooks/useSkillTokenMeta", () => ({ useSkillTokenMeta: () => vi.fn() }));
vi.mock("../../hooks/usePluginTokenMeta", () => ({ usePluginTokenMeta: () => vi.fn() }));

beforeAll(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			disconnect(): void {}
		},
	);
});

afterAll(() => vi.unstubAllGlobals());

const ACTIONS = "[data-testid='side-actions']";

function actionsContainer(): HTMLElement {
	const actions = document.querySelector<HTMLElement>(ACTIONS);
	expect(actions).not.toBeNull();
	const parent = actions?.parentElement;
	expect(parent).not.toBeNull();
	return parent as HTMLElement;
}

it("带图片的用户消息，侧边操作与文字气泡同处一个包裹层", () => {
	render(
		<UserMessage
			message={createConversationUserMessage({
				id: "user-image-text",
				text: "看这张图",
				images: [{ data: "data:image/png;base64,AAAA", mimeType: "image/png", name: "a.png" }],
			})}
		>
			<div data-testid="side-actions" />
		</UserMessage>,
	);

	const parent = actionsContainer();
	expect(parent.querySelector("[data-message-visual='outgoingbubble']")).not.toBeNull();
	// 包裹层里只能有气泡和操作：图片留在外面，否则操作会跟着图片一起被拉高。
	expect(parent.querySelector("img")).toBeNull();
	expect(document.querySelector("img")).not.toBeNull();
});

it("只有图片没有文字时，气泡替用户说一句，图片仍在包裹层外", () => {
	render(
		<UserMessage
			message={createConversationUserMessage({
				id: "user-image-only",
				text: "",
				images: [{ data: "data:image/png;base64,BBBB", mimeType: "image/png", name: "b.png" }],
			})}
		>
			<div data-testid="side-actions" />
		</UserMessage>,
	);

	const parent = actionsContainer();
	// 只有附件时气泡仍然留着（写「请看附件」），侧边操作对准这颗气泡；
	// 但图片不能进包裹层，否则操作会跟着图片一起被拉高。
	expect(parent.querySelector("[data-message-visual='outgoingbubble']")).not.toBeNull();
	expect(parent.querySelector("img")).toBeNull();
	expect(document.querySelector("img")).not.toBeNull();
});
