// @vitest-environment jsdom

import { createConversationUserMessage } from "@shared/conversation";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { projectUserMessage } from "../message-list/userMessageProjection";
import { MarkdownContent } from "./TextBlock";

describe("用户气泡里的 MCP 引用", () => {
	it("指定工具时胶囊显示「服务 · 工具」，未知服务用服务名兜底", async () => {
		const projection = projectUserMessage(
			createConversationUserMessage({ id: "u", text: "用 @mcp:my-server/list_issues 和 @mcp:my-server 查" }),
		);
		render(
			<MarkdownContent
				text={projection.displayText}
				inlineTokens={{ getImageLabel: () => "", annotations: projection.inlineTokenAnnotations }}
			/>,
		);

		expect(await screen.findByText("my-server · list_issues")).toBeTruthy();
		expect(screen.getByTitle("my-server/list_issues")).toBeTruthy();
		expect(screen.getByText("my-server")).toBeTruthy();
	});
});
