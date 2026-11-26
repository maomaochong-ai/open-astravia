// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
	DefaultSessionRowView,
	type DefaultSessionRowViewProps,
	SessionRowView,
} from "@astravia-org/theme-ui/project";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

function props(overrides: Partial<DefaultSessionRowViewProps> = {}): DefaultSessionRowViewProps {
	return {
		active: false,
		contextMenuEnabled: false,
		label: "Conversation",
		renaming: false,
		running: false,
		scheduled: false,
		onOpenContextMenu: vi.fn(),
		onRename: vi.fn(),
		onRenameDone: vi.fn(),
		onSelect: vi.fn(),
		...overrides,
	};
}

describe("DefaultSessionRowView leading icon", () => {
	it("applies the selected background without a color transition", () => {
		const view = render(<DefaultSessionRowView {...props({ active: true })} />);
		const row = view.getByRole("button", { name: "Conversation" });

		expect(row.className).toContain("bg-primary/15");
		expect(row.style.transitionProperty).toBe("color, border-color");
		expect(row.style.transitionProperty).not.toContain("background-color");
	});

	it("selects synchronously and defers scroll measurement until after a paint", () => {
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			frames.push(callback);
			return frames.length;
		});
		try {
			const onSelect = vi.fn();
			const view = render(
				<div data-sidebar-selection-scroll="true">
					<DefaultSessionRowView {...props({ onSelect })} />
				</div>,
			);
			const row = view.getByRole("button", { name: "Conversation" });
			const scrollParent = view.container.querySelector<HTMLElement>(
				'[data-sidebar-selection-scroll="true"]',
			);
			if (!scrollParent) throw new Error("missing scroll parent");
			Object.defineProperties(scrollParent, {
				clientHeight: { configurable: true, value: 100 },
				scrollHeight: { configurable: true, value: 300 },
			});
			vi.spyOn(scrollParent, "getBoundingClientRect").mockReturnValue({
				bottom: 100,
				height: 100,
				left: 0,
				right: 200,
				top: 0,
				width: 200,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			});
			const measureRow = vi.spyOn(row, "getBoundingClientRect");

			fireEvent.click(row);

			expect(onSelect).toHaveBeenCalledOnce();
			expect(measureRow).not.toHaveBeenCalled();
			act(() => frames.shift()?.(0));
			expect(measureRow).not.toHaveBeenCalled();
			act(() => frames.shift()?.(16));
			expect(measureRow).toHaveBeenCalledOnce();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("forwards the context-menu gesture for an enabled Team conversation row", () => {
		const onOpenContextMenu = vi.fn();
		const view = render(
			<DefaultSessionRowView
				{...props({
					contextMenuEnabled: true,
					iconClassName: "icon-[solar--users-group-rounded-linear]",
					label: "Team task",
					onOpenContextMenu,
				})}
			/>,
		);

		fireEvent.contextMenu(view.getByRole("button", { name: "Team task" }), {
			clientX: 24,
			clientY: 36,
		});

		expect(onOpenContextMenu).toHaveBeenCalledOnce();
	});

	it("renders exactly one icon when a source icon is provided", () => {
		const view = render(
			<DefaultSessionRowView {...props({ iconClassName: "icon-[solar--users-group-rounded-linear]" })} />,
		);

		expect(view.container.querySelectorAll('[data-session-leading-icon="true"]')).toHaveLength(1);
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--users-group-rounded-linear]",
		);
	});

	it("uses status precedence without adding another icon", () => {
		const view = render(
			<DefaultSessionRowView
				{...props({
					iconClassName: "icon-[solar--users-group-rounded-linear]",
					pinned: true,
					forked: true,
					scheduled: true,
					running: true,
				})}
			/>,
		);

		const icons = view.container.querySelectorAll('[data-session-leading-icon="true"]');
		expect(icons).toHaveLength(1);
		expect(icons[0]?.className).toContain("icon-[solar--refresh-linear]");
	});

	it("keeps status icons on the left and grouped avatars on the right", () => {
		const view = render(
			<DefaultSessionRowView
				{...props({
					trailingAvatarUrls: ["/avatar.webp"],
					running: true,
				})}
			/>,
		);

		expect(view.container.querySelector('[data-avatar-stack="true"]')?.querySelectorAll("img")).toHaveLength(1);
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--refresh-linear]",
		);
	});

	it("shows three members directly and overlays the remaining count on the third avatar", () => {
		const threeAvatars = Array.from({ length: 3 }, (_, index) => `/avatar-${index}.webp`);
		const view = render(<DefaultSessionRowView {...props({ trailingAvatarUrls: threeAvatars })} />);
		const stack = view.container.querySelector('[data-avatar-stack="true"]');

		expect(stack?.querySelectorAll("img")).toHaveLength(3);
		expect(stack?.querySelector('[data-avatar-overflow]')).toBeNull();
		view.rerender(<DefaultSessionRowView {...props({ trailingAvatarUrls: [...threeAvatars, "/avatar-3.webp"] })} />);

		const overflow = view.container.querySelector('[data-avatar-overflow="1"]');
		expect(view.container.querySelectorAll('[data-avatar-stack="true"] img')).toHaveLength(3);
		expect(view.container.querySelectorAll('[data-avatar-stack="true"] img')[2]?.getAttribute("src")).toBe("/avatar-2.webp");
		expect(overflow?.textContent).toBe("+1");
		expect(overflow?.parentElement?.querySelector("img")?.getAttribute("src")).toBe("/avatar-2.webp");
		expect(overflow?.className).toContain("bg-background/60");
	});

	it("bounds a large avatar collection to three faces with an overlaid overflow marker", () => {
		const avatarUrls = Array.from({ length: 32 }, (_, index) => `/avatar-${index}.webp`);
		const view = render(<DefaultSessionRowView {...props({ trailingAvatarUrls: avatarUrls })} />);

		const stack = view.container.querySelector('[data-avatar-stack="true"]');
		expect(stack?.querySelectorAll("img")).toHaveLength(3);
		expect(stack?.textContent).toBe("+29");
		expect(stack?.querySelector('[data-avatar-overflow="29"]')).not.toBeNull();
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--chat-round-line-linear]",
		);
	});

	it("falls back to the source icon when no avatars are available", () => {
		const view = render(
			<DefaultSessionRowView
				{...props({
					iconClassName: "icon-[solar--users-group-rounded-linear]",
					trailingAvatarUrls: [],
				})}
			/>,
		);

		expect(view.container.querySelector('[data-avatar-stack="true"]')).toBeNull();
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--users-group-rounded-linear]",
		);
	});

	it.each([1, 3])("renders all avatars without an overflow marker for %i members", (count) => {
		const avatarUrls = Array.from({ length: count }, (_, index) => `/avatar-${index}.webp`);
		const view = render(<DefaultSessionRowView {...props({ trailingAvatarUrls: avatarUrls })} />);
		const stack = view.container.querySelector('[data-avatar-stack="true"]');

		expect(stack?.querySelectorAll("img")).toHaveLength(count);
		expect(stack?.textContent).toBe("");
	});
});

describe("DefaultSessionRowView tag dots", () => {
	function dots(container: HTMLElement): HTMLElement | null {
		return container.querySelector("[data-session-tag-dots]");
	}

	it("replaces the leading icon with one color dot for a single tag", () => {
		const view = render(<DefaultSessionRowView {...props({ tagColors: ["#ff5f57"] })} />);

		expect(view.container.querySelector('[data-session-leading-icon="true"]')).toBeNull();
		expect(dots(view.container)?.getAttribute("data-session-tag-dots")).toBe("1");
		expect(dots(view.container)?.querySelectorAll("span")).toHaveLength(1);
	});

	it.each([2, 3])("stacks %i tags inside the icon-sized slot", (count) => {
		const colors = ["#ff5f57", "#0a84ff", "#32d74b"].slice(0, count);
		const view = render(<DefaultSessionRowView {...props({ tagColors: colors })} />);

		const group = dots(view.container);
		expect(group?.querySelectorAll("span")).toHaveLength(count);
		// 文字左对齐的前提：色点组与图标同宽，色点只在盒内铺开。
		expect(group?.className).toContain("w-3.5");
	});

	it("lays four tags out as a static 2×2 grid", () => {
		const colors = ["#ff5f57", "#ff9f0a", "#ffd60a", "#32d74b"];
		const view = render(<DefaultSessionRowView {...props({ tagColors: colors })} />);

		const group = dots(view.container);
		expect(group?.querySelectorAll("span")).toHaveLength(4);
		expect(group?.querySelector("[data-tag-dot-cycling]")).toBeNull();
	});

	it("keeps the 2×2 grid beyond four tags and cycles the fourth dot through the rest", () => {
		vi.useFakeTimers();
		try {
			const colors = ["#ff5f57", "#ff9f0a", "#ffd60a", "#32d74b", "#0a84ff"];
			const view = render(<DefaultSessionRowView {...props({ tagColors: colors })} />);
			const cycling = (): HTMLElement | null => view.container.querySelector("[data-tag-dot-cycling]");

			expect(dots(view.container)?.querySelectorAll("span")).toHaveLength(4);
			const first = cycling()?.style.backgroundColor;
			act(() => {
				vi.advanceTimersByTime(1600);
			});

			expect(cycling()?.style.backgroundColor).not.toBe(first);
		} finally {
			vi.useRealTimers();
		}
	});

	it("yields the slot back to the running indicator while the conversation streams", () => {
		const view = render(<DefaultSessionRowView {...props({ running: true, tagColors: ["#ff5f57"] })} />);

		expect(dots(view.container)).toBeNull();
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--refresh-linear]",
		);
	});
});

describe("SessionRowView Team identity", () => {
	it("applies the selected background without a color transition", () => {
		const view = render(
			<SessionRowView
				active
				label="Conversation"
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);
		const row = view.getByRole("button", { name: "Conversation" });

		expect(row.className).toContain("bg-accent");
		expect(row.style.transitionProperty).toBe("color, border-color");
		expect(row.style.transitionProperty).not.toContain("background-color");
	});

	it("forwards the context-menu gesture from a Team conversation inside a project", () => {
		const onOpenContextMenu = vi.fn();
		const view = render(
			<SessionRowView
				active={false}
				iconClassName="icon-[solar--users-group-rounded-linear]"
				label="Team task"
				onOpenContextMenu={onOpenContextMenu}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);

		fireEvent.contextMenu(view.getByRole("button", { name: "Team task" }), {
			clientX: 48,
			clientY: 72,
		});

		expect(onOpenContextMenu).toHaveBeenCalledOnce();
	});

	it("keeps the ordinary status icon inside the row-owned project indentation", () => {
		const view = render(
			<SessionRowView
				active={false}
				label="Conversation"
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);

		// 行首图标位是固定 34px 的网格列（0.6.7 起），不再靠内边距对齐。
		expect(view.getAllByRole("button")[0]?.className).toContain("grid-cols-[34px_minmax(0,1fr)]");
		// 空闲会话不占行首图标位：图标列只给运行中 / 定时 / 等你处理留位置。
		expect(view.container.querySelector('[data-session-leading-icon="true"]')).toBeNull();
	});

	it("renders the Agent Team icon before the task title and member avatars at the trailing edge", () => {
		const view = render(
			<SessionRowView
				active={false}
				iconClassName="icon-[solar--users-group-rounded-linear]"
				label="Review deployment plan"
				trailingAvatarUrls={["/master.webp", "/architect.webp", "/executor.webp"]}
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);

		expect(view.getByText("Review deployment plan")).toBeTruthy();
		// 行首图标位是固定 34px 的网格列（0.6.7 起），不再靠内边距对齐。
		expect(view.getAllByRole("button")[0]?.className).toContain("grid-cols-[34px_minmax(0,1fr)]");
		expect(view.queryByText("Dev Team")).toBeNull();
		expect(view.queryByText("now")).toBeNull();
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--users-group-rounded-linear]",
		);
		expect(view.container.querySelector('[data-avatar-stack="true"]')?.querySelectorAll("img")).toHaveLength(3);
	});

	it("replaces the Agent Team icon with the running spinner without moving member avatars", () => {
		const view = render(
			<SessionRowView
				active={false}
				iconClassName="icon-[solar--users-group-rounded-linear]"
				label="Review deployment plan"
				trailingAvatarUrls={["/master.webp", "/executor.webp"]}
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={true}
				scheduled={false}
			/>,
		);

		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain(
			"icon-[solar--refresh-linear]",
		);
		expect(view.container.querySelector('[data-session-leading-icon="true"]')?.className).toContain("animate-spin");
		expect(view.container.querySelector('[data-avatar-stack="true"]')?.querySelectorAll("img")).toHaveLength(2);
	});
});

describe("session row hover more trigger", () => {
	function moreTrigger(container: HTMLElement): HTMLElement | null {
		return container.querySelector<HTMLElement>('[data-session-more-trigger="true"]');
	}

	it("opens the same context menu as a right click, without selecting the conversation", () => {
		const onOpenContextMenu = vi.fn();
		const onSelect = vi.fn();
		const view = render(
			<DefaultSessionRowView
				{...props({ contextMenuEnabled: true, onOpenContextMenu, onSelect })}
			/>,
		);
		const trigger = moreTrigger(view.container);
		if (!trigger) throw new Error("missing more trigger");

		fireEvent.click(trigger, { clientX: 120, clientY: 64 });

		expect(onOpenContextMenu).toHaveBeenCalledOnce();
		expect(onSelect).not.toHaveBeenCalled();
	});

	it("stays out of the way while the row is being renamed", () => {
		const view = render(
			<DefaultSessionRowView {...props({ contextMenuEnabled: true, renaming: true })} />,
		);

		expect(moreTrigger(view.container)).toBeNull();
	});

	it("is absent on rows whose context menu is disabled", () => {
		const view = render(<DefaultSessionRowView {...props({ contextMenuEnabled: false })} />);

		expect(moreTrigger(view.container)).toBeNull();
	});

	it("forwards the project session row trigger to the context menu handler", () => {
		const onOpenContextMenu = vi.fn();
		const view = render(
			<SessionRowView
				active={false}
				label="Conversation"
				onOpenContextMenu={onOpenContextMenu}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);
		const trigger = moreTrigger(view.container);
		if (!trigger) throw new Error("missing more trigger");

		fireEvent.click(trigger, { clientX: 32, clientY: 48 });

		expect(onOpenContextMenu).toHaveBeenCalledOnce();
	});
});

describe("session row title overflow", () => {
	const longTitle = "A conversation title that is much wider than the sidebar";

	function makeTitleOverflow(title: HTMLElement): void {
		Object.defineProperties(title, {
			clientWidth: { configurable: true, value: 120 },
			scrollWidth: { configurable: true, value: 360 },
		});
	}

	it("keeps default-list titles truncated until the pointer hovers the overflowing title", () => {
		const view = render(<DefaultSessionRowView {...props({ label: longTitle })} />);
		const title = view.getByText(longTitle);
		const titleViewport = title.closest<HTMLElement>('[data-session-title="true"]');
		if (!titleViewport) throw new Error("missing session title viewport");

		expect(titleViewport.getAttribute("title")).toBe(longTitle);
		expect(title.className).toContain("truncate");
		makeTitleOverflow(title);

		fireEvent.mouseEnter(titleViewport);

		expect(titleViewport.dataset.sessionTitleScrolling).toBe("true");
		const scrollingTitle = view.getByText(longTitle);
		expect(scrollingTitle.className).not.toContain("truncate");
		expect(
			Number.parseFloat(scrollingTitle.style.getPropertyValue("--session-title-marquee-duration")),
		).toBeLessThanOrEqual(4.6);

		fireEvent.mouseLeave(titleViewport);

		expect(titleViewport.dataset.sessionTitleScrolling).toBeUndefined();
		expect(view.getByText(longTitle).className).toContain("truncate");
	});

	it("uses the same hover marquee contract for project conversation titles", () => {
		const view = render(
			<SessionRowView
				active={false}
				label={longTitle}
				onOpenContextMenu={vi.fn()}
				onRename={vi.fn()}
				onRenameDone={vi.fn()}
				onSelect={vi.fn()}
				renaming={false}
				running={false}
				scheduled={false}
			/>,
		);
		const title = view.getByText(longTitle);
		const titleViewport = title.closest<HTMLElement>('[data-session-title="true"]');
		if (!titleViewport) throw new Error("missing session title viewport");
		makeTitleOverflow(title);

		fireEvent.mouseEnter(titleViewport);

		expect(titleViewport.getAttribute("title")).toBe(longTitle);
		expect(titleViewport.dataset.sessionTitleScrolling).toBe("true");
		expect(view.getByText(longTitle).className).not.toContain("truncate");
	});

	it("does not animate a title that already fits", () => {
		const view = render(<DefaultSessionRowView {...props({ label: "Short title" })} />);
		const title = view.getByText("Short title");
		const titleViewport = title.closest<HTMLElement>('[data-session-title="true"]');
		if (!titleViewport) throw new Error("missing session title viewport");
		Object.defineProperties(title, {
			clientWidth: { configurable: true, value: 120 },
			scrollWidth: { configurable: true, value: 100 },
		});

		fireEvent.mouseEnter(titleViewport);

		expect(titleViewport.dataset.sessionTitleScrolling).toBeUndefined();
		expect(view.getByText("Short title").className).toContain("truncate");
	});
});
