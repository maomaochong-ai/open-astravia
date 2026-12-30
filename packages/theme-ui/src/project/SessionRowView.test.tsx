// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionRowView } from "./SessionRowView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderRow(overrides: Partial<React.ComponentProps<typeof SessionRowView>> = {}) {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<SessionRowView
				active={false}
				label="带标签的项目会话"
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
				{...overrides}
			/>,
		);
	});
	return container;
}

describe("项目会话行的标签色点", () => {
	it("shows tag dots when the row is idle and hides the pin icon", () => {
		const el = renderRow({ pinned: true, tagColors: ["#ff5f57", "#4f8bff"] });
		expect(el.querySelector('[data-session-tag-dots="2"]')).not.toBeNull();
		expect(el.querySelector(".icon-\\[solar--pin-linear\\]")).toBeNull();
	});

	it("lets waiting, running and scheduled states take precedence over tag dots", () => {
		expect(renderRow({ waiting: true, tagColors: ["#ff5f57"] }).querySelector("[data-session-tag-dots]")).toBeNull();
		expect(renderRow({ running: true, tagColors: ["#ff5f57"] }).querySelector("[data-session-tag-dots]")).toBeNull();
		expect(renderRow({ scheduled: true, tagColors: ["#ff5f57"] }).querySelector("[data-session-tag-dots]")).toBeNull();
	});

	it("keeps the pin icon when there are no tag colors", () => {
		const el = renderRow({ pinned: true, tagColors: [] });
		expect(el.querySelector("[data-session-tag-dots]")).toBeNull();
		expect(el.querySelector(".icon-\\[solar--pin-linear\\]")).not.toBeNull();
	});
});
