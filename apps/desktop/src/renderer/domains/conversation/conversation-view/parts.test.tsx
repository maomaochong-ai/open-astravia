// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Usage } from "@astravia/ai";
import { createConversationAgentMessage, createConversationUserMessage } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import userEvent from "@testing-library/user-event";
import { atom } from "jotai";
import { Component, type ComponentProps, Fragment, type ReactNode, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageListModel } from "../components/message-list/types";
import { ConversationExtensionRegistry } from "./extensions";
import { ConversationFeedContext, createConversationFeed } from "./feed";
import { ConversationFooter, ConversationMessages, ConversationScrollToBottom, ConversationTimelineRail } from "./parts";
import { ConversationViewportFrame } from "./viewport-frame";

/** 这个文件只测布局与滚动契约，消息内容由 model 直接给出，feed 的 items 保持为空。 */
const EMPTY_ITEMS = atom<readonly ChatConversationItem[]>([]);
/** The default composition the old MessageListView rendered, driven by a prepared model. */
function MessageListView({
	model,
	children,
	deferredContentReady,
	sessionId = null,
}: {
	model: MessageListModel;
	children?: ReactNode;
	deferredContentReady: boolean;
	sessionId?: string | null;
}) {
	// 部件按契约必须挂在 Conversation.Root 之下（Footer 读 feed.pendingLabel），
	// 这里用同一套 context 装配，而不是绕开它直接拼部件。
	const feed = createConversationFeed({
		key: sessionId ?? null,
		items: EMPTY_ITEMS,
		workspace: { id: "workspace", cwd: "/workspace" } as never,
	});
	return (
		<ConversationFeedContext.Provider value={feed}>
			<ConversationExtensionRegistry>
				<ConversationViewportFrame
					model={{
						...model,
						feedKey: sessionId ?? null,
						deferredContentReady,
					}}
				>
					<ConversationMessages />
					<ConversationFooter>{children}</ConversationFooter>
					<ConversationTimelineRail />
					<ConversationScrollToBottom />
				</ConversationViewportFrame>
			</ConversationExtensionRegistry>
		</ConversationFeedContext.Provider>
	);
}

const captured = vi.hoisted(() => ({
	virtuosoProps: undefined as Record<string, unknown> | undefined,
	messageItemProps: [] as Array<Record<string, unknown>>,
	virtualListMounts: 0,
	virtualListUnmounts: 0,
	/** 会抛错的消息 id；默认空集合，既有用例行为不变。 */
	throwFor: new Set<string>(),
}));

/** 只在测试里存在的根级错误边界：用来证明单行崩溃没有冒到页面层。 */
const rootFallback = { failed: false };

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("react-virtuoso", () => ({
	Virtuoso: (props: Record<string, unknown>) => {
		captured.virtuosoProps = props;
		const data = props.data as Array<{ id: string }>;
		const itemContent = props.itemContent as (index: number, message: { id: string }) => JSX.Element;
		return (
			<div>
				{data.map((message, index) => (
					<Fragment key={message.id}>{itemContent(index, message)}</Fragment>
				))}
			</div>
		);
	},
}));

vi.mock("@astravia-org/theme-ui/chat/MessageFeedView", () => ({
	MessageFeed: {
		Root: ({ children }: { children: ReactNode }) => <>{children}</>,
		VirtualList: (props: Record<string, unknown>) => {
			useEffect(() => {
				captured.virtualListMounts++;
				return () => {
					captured.virtualListUnmounts++;
				};
			}, []);
			captured.virtuosoProps = props;
			const data = props.items as Array<{ id: string; renderKey?: string }>;
			const getKey = props.getKey as (message: { id: string; renderKey?: string }) => string;
			const children = Array.isArray(props.children) ? props.children : [props.children];
			const itemContent = children.find((child) => typeof child === "function") as (
				message: { id: string; renderKey?: string },
				index: number,
			) => JSX.Element;
			const firstItemIndex = typeof props.firstItemIndex === "number" ? props.firstItemIndex : 0;
			return (
				<div>
					{data.map((message, index) => (
						<Fragment key={getKey(message)}>{itemContent(message, index + firstItemIndex)}</Fragment>
					))}
					{children.filter((child) => typeof child !== "function") as ReactNode[]}
				</div>
			);
		},
		Footer: ({ children }: { children: ReactNode }) => <>{children}</>,
	},
	MessageFeedLayout: {
		Frame: ({ children }: { children: ReactNode }) => <>{children}</>,
		Viewport: ({ children }: { children: ReactNode }) => <>{children}</>,
		Virtualizer: ({ children }: { children: ReactNode }) => <>{children}</>,
		List: () => null,
		LeftRail: ({ children }: { children: ReactNode }) => (
			<div className="pointer-events-none absolute top-1/2 left-3 z-20 -translate-y-1/2 @max-[52rem]:hidden">
				{children}
			</div>
		),
		RailContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
	},
}));

vi.mock("../hooks/useMessageSelectionContextMenu", () => ({
	useMessageSelectionContextMenu: () => ({
		containerRef: { current: null },
		selection: null,
		onCopy: vi.fn(),
		onAddToInput: vi.fn(),
		onContextMenuCapture: vi.fn(),
	}),
}));

vi.mock("../components/message-list/MessageItem", () => ({
	GuideMessageBoundary: () => <div data-testid="guide-message-boundary" />,
	ModelSwitchBoundary: ({ from, to }: { from: string; to: string }) => <div>{`${from} → ${to}`}</div>,
}));
vi.mock("./defaults", async () => {
	const { useContext } = await import("react");
	const { useMessageRow } = await import("./message-scope");
	const { ConversationUsagesContext } = await import("./usages");
	function Row() {
		const row = useMessageRow();
		const sessionUsages = useContext(ConversationUsagesContext);
		captured.messageItemProps.push({ ...row, sessionUsages });
		if (captured.throwFor.has(row.message.id)) throw new Error("markdown render exploded");
		return <div data-testid="full-message">{row.message.id}</div>;
	}
	return { DefaultUserMessage: Row, DefaultAgentMessage: Row, DefaultEventMessage: Row };
});
vi.mock("../components/message-list/MessageTimeline", () => ({
	MessageTimeline: ({
		onNavigate,
		activeMessageIndex,
	}: {
		onNavigate: (index: number) => void;
		activeMessageIndex?: number;
	}) => (
		<>
			<button type="button" onClick={() => onNavigate(3)}>
				message timeline
			</button>
			<span data-testid="active-message-index">{activeMessageIndex}</span>
		</>
	),
}));

function props(
	deferredContentReady: boolean,
	isStreaming = false,
	showScrollToBottom = false,
): ComponentProps<typeof MessageListView> {
	const scrollToMessage = vi.fn();
	const scrollToBottom = vi.fn();
	return {
		model: {
			isStreaming,
			messages: [createConversationAgentMessage({ id: "message-1", text: "full content", blocks: [] })],
			modelSwitchLabels: new Map(),
			replySegments: new Map(),
			scroll: {
				virtuosoRef: { current: null },
				scrollerRef: vi.fn(),
				onAtBottomChange: vi.fn(),
				onTotalListHeightChange: vi.fn(),
				scrollToBottom,
				scrollToMessage,
				showScrollToBottom,
				followOutput: "auto",
				initialTopMostItemIndex: 0,
			} as never,
			tailMessageId: "message-1",
			participantsById: new Map(),
			participants: [],
		},
		sessionId: "/sessions/a.jsonl",
		deferredContentReady,
	};
}

/** 每个用例都从“无抛错消息、根边界未触发”的状态开始。 */
function resetCaptured(): void {
	cleanup();
	captured.virtuosoProps = undefined;
	captured.messageItemProps = [];
	captured.virtualListMounts = 0;
	captured.virtualListUnmounts = 0;
	captured.throwFor.clear();
	rootFallback.failed = false;
}

/**
 * 测试专用的根级边界：真实桌面应用里这里是 React Router 的 route errorElement，
 * 一旦被触发整页对话就被错误页替掉。
 */
class RootFallbackProbe extends Component<{ children: ReactNode }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		rootFallback.failed = true;
		return { failed: true };
	}

	render(): ReactNode {
		return this.state.failed ? <div data-testid="root-fallback">page failed</div> : this.props.children;
	}
}

describe("MessageListView virtualization", () => {
	beforeEach(resetCaptured);

	it("非关键内容就绪不会在滚动期间改写虚拟列表布局参数", () => {
		const initial = props(false);
		const { rerender } = render(<MessageListView {...initial} />);

		expect(screen.getByTestId("full-message").textContent).toBe("message-1");
		expect(captured.virtuosoProps?.overscan).toBe(0);
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });
		expect(captured.virtuosoProps?.heightEstimates).toEqual([expect.any(Number)]);
		expect(captured.virtuosoProps?.defaultItemHeight).toBeUndefined();
		expect(captured.virtuosoProps?.itemSize).toEqual(expect.any(Function));
		expect(captured.virtuosoProps?.followOutput).toBe("auto");
		expect(captured.virtuosoProps?.initialTopMostItemIndex).toBe(0);
		expect(captured.virtuosoProps?.totalListHeightChanged).toEqual(expect.any(Function));
		// 普通滚动始终保留真实消息；不能让 Virtuoso 用空白占位替换整屏内容。
		expect(captured.virtuosoProps?.scrollSeekConfiguration).toBeUndefined();
		expect(screen.queryByRole("button", { name: "message timeline" })).toBeNull();

		rerender(<MessageListView {...props(true)} />);

		expect(captured.virtuosoProps?.overscan).toBe(0);
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });
		expect(captured.virtuosoProps?.scrollSeekConfiguration).toBeUndefined();
		expect(screen.queryByRole("button", { name: "message timeline" })).not.toBeNull();
	});

	it("缓存消息实测高度供同一会话后续渲染复用", () => {
		const viewProps = props(true);
		const { rerender } = render(<MessageListView {...viewProps} />);
		const itemSize = captured.virtuosoProps?.itemSize as (
			element: HTMLElement,
			field: "offsetHeight" | "offsetWidth",
		) => number;
		const element = document.createElement("div");
		element.dataset.index = "0";
		Object.defineProperty(element, "offsetHeight", { configurable: true, value: 460 });

		expect(itemSize(element, "offsetHeight")).toBe(460);

		rerender(<MessageListView {...props(true)} />);
		expect(captured.virtuosoProps?.heightEstimates).toEqual([460]);
	});

	it("真实会话切换会重建高度树，临时会话解析为持久路径时保持当前列表", () => {
		const pending = props(true);
		pending.sessionId = null;
		const { rerender } = render(<MessageListView {...pending} />);
		expect(captured.virtualListMounts).toBe(1);

		const resolved = props(true);
		rerender(<MessageListView {...resolved} />);
		expect(captured.virtualListMounts).toBe(1);
		expect(captured.virtualListUnmounts).toBe(0);

		const switched = props(true);
		switched.sessionId = "/sessions/b.jsonl";
		switched.model.messages = [
			createConversationAgentMessage({ id: "message-b", text: "other conversation", blocks: [] }),
		];
		rerender(<MessageListView {...switched} />);

		expect(captured.virtualListMounts).toBe(2);
		expect(captured.virtualListUnmounts).toBe(1);
	});

	it("恢复已测量位置时立即启用历史缓冲且不启用尾随", () => {
		const restoreStateFrom = { scrollTop: 320, ranges: [] };
		const initialBase = props(false);
		const initial = {
			...initialBase,
			model: {
				...initialBase.model,
				scroll: {
					...initialBase.model.scroll,
					followOutput: false,
					restoreStateFrom,
					initialTopMostItemIndex: undefined,
				},
			},
		};
		const { rerender } = render(<MessageListView {...initial} />);

		expect(screen.getByTestId("full-message").textContent).toBe("message-1");
		expect(captured.virtuosoProps?.followOutput).toBe(false);
		expect(captured.virtuosoProps?.restoreStateFrom).toEqual({ scrollTop: 320, ranges: [] });
		expect(captured.virtuosoProps?.initialTopMostItemIndex).toBeUndefined();
		expect(captured.virtuosoProps?.overscan).toBe(0);
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });

		const expandedBase = props(true);
		const expanded = {
			...expandedBase,
			model: {
				...expandedBase.model,
				scroll: {
					...expandedBase.model.scroll,
					followOutput: false,
					restoreStateFrom,
					initialTopMostItemIndex: undefined,
				},
			},
		};
		rerender(<MessageListView {...expanded} />);

		expect(captured.virtuosoProps?.initialTopMostItemIndex).toBeUndefined();
		expect(captured.virtuosoProps?.overscan).toBe(0);
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });
	});

	it("消息从乐观状态规范化为持久化状态时保留可见 DOM 行", () => {
		const initial = props(true, true);
		initial.model.messages = [
			{
				...createConversationAgentMessage({ id: "waiting-message", text: "", blocks: [] }),
				renderKey: "team:agent-turn:leader:request",
			},
		];
		const { rerender } = render(<MessageListView {...initial} />);
		const visibleRow = screen.getByTestId("full-message");

		const persisted = props(true);
		persisted.model.messages = [
			{
				...createConversationAgentMessage({ id: "persisted-message", text: "done", blocks: [] }),
				renderKey: "team:agent-turn:leader:request",
			},
		];
		rerender(<MessageListView {...persisted} />);

		expect(screen.getByTestId("full-message")).toBe(visibleRow);
		expect(visibleRow.textContent).toBe("persisted-message");
	});

	it("空会话保留固定布局参数并提供空高度表", () => {
		const viewProps = props(false);
		viewProps.model.messages = [];
		render(<MessageListView {...viewProps} />);

		expect(captured.virtuosoProps?.overscan).toBe(0);
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });
		expect(captured.virtuosoProps?.heightEstimates).toEqual([]);
	});

	it("流式回复期间沿用同一套固定渲染窗口", () => {
		render(<MessageListView {...props(true, true)} />);

		expect(captured.virtuosoProps?.increaseViewportBy).toEqual({ top: 320, bottom: 80 });
		expect(captured.virtuosoProps?.minOverscanItemCount).toBeUndefined();
	});

	it("在切换模型的用户消息前显示来源和目标模型", () => {
		const viewProps = props(true);
		viewProps.model.messages = [
			createConversationUserMessage({ id: "u1", text: "first", model: { provider: "openai", id: "gpt-4" } }),
			createConversationUserMessage({ id: "u2", text: "second", model: { provider: "openai", id: "gpt-5" } }),
		];
		viewProps.model.modelSwitchLabels = new Map([["u2", { from: "GPT-4", to: "GPT-5" }]]);
		render(<MessageListView {...viewProps} />);
		expect(screen.getByText("GPT-4 → GPT-5")).toBeTruthy();
	});

	it("在待注入的引导消息前显示明显的引导边界提示", () => {
		const viewProps = props(true);
		viewProps.model.messages = [
			createConversationUserMessage({ id: "u-guide", text: "guide me", guidePending: true }),
		];
		render(<MessageListView {...viewProps} />);
		expect(screen.getByTestId("guide-message-boundary")).toBeTruthy();
	});

	it("把时间线的消息索引交给统一滚动模型", async () => {
		const viewProps = props(true);
		render(<MessageListView {...viewProps} />);

		await userEvent.click(screen.getByRole("button", { name: "message timeline" }));

		expect(viewProps.model.scroll.scrollToMessage).toHaveBeenCalledWith(3);
		expect(captured.virtuosoProps?.itemsRendered).toEqual(expect.any(Function));
	});

	it("分页窗口下时间线跳转仍传 0 基 data index，不会被 firstItemIndex 偏移", async () => {
		const viewProps = props(true);
		const pagedModel = {
			...viewProps.model,
			firstItemIndex: 1_000_000,
			hasEarlierHistory: true,
			loadEarlierHistory: vi.fn(),
			scroll: { ...viewProps.model.scroll, scrollerElement: document.createElement("div") },
		};
		render(<MessageListView {...viewProps} model={pagedModel as never} />);

		await userEvent.click(screen.getByRole("button", { name: "message timeline" }));

		expect(viewProps.model.scroll.scrollToMessage).toHaveBeenCalledWith(3);
		expect(viewProps.model.scroll.scrollToMessage).not.toHaveBeenCalledWith(1_000_003);

		// itemsRendered 回传绝对索引，时间线活动项必须换算回 0 基数组位置。
		const itemsRendered = captured.virtuosoProps?.itemsRendered as (items: unknown[]) => void;
		act(() => {
			itemsRendered([{ index: 1_000_002, offset: 0, size: 100 }]);
		});
		await waitFor(() => expect(screen.getByTestId("active-message-index").textContent).toBe("2"));
	});

	it("离底部超过阈值时在输入区上方提供回到底部按钮", async () => {
		const viewProps = props(true, false, true);
		render(<MessageListView {...viewProps} />);

		const button = screen.getByRole("button", { name: "messageList.scrollToBottom" });
		expect(button.dataset.slot).toBe("glass-button");
		expect(button.hasAttribute("data-message-feed-floating")).toBe(true);
		expect(button.className).toContain("bottom-3");
		expect(button.className).toContain("left-1/2");
		expect(button.querySelector("[aria-hidden='true']")?.className).toContain("solar--arrow-down-linear");

		await userEvent.click(button);
		expect(viewProps.model.scroll.scrollToBottom).toHaveBeenCalledOnce();
	});

	it("接近会话底部时不显示回到底部按钮", () => {
		render(<MessageListView {...props(true)} />);

		expect(screen.queryByRole("button", { name: "messageList.scrollToBottom" })).toBeNull();
	});

	it("把提问目录悬浮在会话区域左侧，不占消息列宽度", () => {
		render(<MessageListView {...props(true)} />);
		const trigger = screen.getByRole("button", { name: "message timeline" });
		const host = trigger.closest(".absolute");
		expect(host?.className).toContain("left-3");
		expect(host?.className).not.toMatch(/\bright-/);
	});

	it("窄屏隐藏提问目录，避免压住右对齐气泡", () => {
		render(<MessageListView {...props(true)} />);
		const host = screen.getByRole("button", { name: "message timeline" }).closest(".absolute");
		expect(host?.className).toContain("@max-[52rem]:hidden");
	});

	it("把所有历史助手消息的 usage 汇总后传给 Token 面板", () => {
		const firstUsage = usage({ input: 20, output: 10 });
		const secondUsage = usage({ input: 100, output: 70 });
		const viewProps = props(true);
		viewProps.model.messages = [
			createConversationAgentMessage({ id: "message-1", text: "first", blocks: [], usages: [firstUsage] }),
			createConversationAgentMessage({ id: "message-2", text: "second", blocks: [], usages: [secondUsage] }),
		];

		render(<MessageListView {...viewProps} />);

		expect(captured.messageItemProps).toHaveLength(2);
		expect(captured.messageItemProps[0].sessionUsages).toEqual([firstUsage, secondUsage]);
		expect(captured.messageItemProps[1].sessionUsages).toEqual([firstUsage, secondUsage]);
	});
});

describe("MessageListView row isolation", () => {
	beforeEach(resetCaptured);

	function twoMessages(): ComponentProps<typeof MessageListView> {
		const viewProps = props(true);
		viewProps.model.messages = [
			createConversationAgentMessage({ id: "message-ok", text: "still visible", blocks: [] }),
			createConversationAgentMessage({ id: "message-boom", text: "explodes", blocks: [] }),
		];
		return viewProps;
	}

	/** React 自己也会把捕获到的错误打一遍 console.error，这里静音并留出断言入口。 */
	function muteConsoleError(): ReturnType<typeof vi.spyOn> {
		return vi.spyOn(console, "error").mockImplementation(() => undefined);
	}

	it("单条消息渲染崩溃只降级该行，不换掉整页", () => {
		const error = muteConsoleError();
		captured.throwFor.add("message-boom");

		render(
			<RootFallbackProbe>
				<MessageListView {...twoMessages()} />
			</RootFallbackProbe>,
		);

		const brokenRow = document.querySelector('[data-entry-id="message-boom"]');
		expect(brokenRow).not.toBeNull();
		expect(brokenRow?.querySelector("[data-message-render-failed]")).not.toBeNull();
		expect(brokenRow?.textContent).toContain("messageList.rowRenderFailed.title");
		// 同一列表的其余消息照常渲染。
		expect(screen.getAllByTestId("full-message").map((node) => node.textContent)).toEqual(["message-ok"]);
		// 页面级 fallback 没有被触发。
		expect(rootFallback.failed).toBe(false);
		expect(screen.queryByTestId("root-fallback")).toBeNull();
		// 失败留了日志，能被 renderer 日志链路带走。
		const logged = error.mock.calls.find((call) => call[0] === "Message row failed to render");
		expect(logged).toBeDefined();
		expect(String(logged?.[2])).toContain("at ");

		error.mockRestore();
	});

	it("该行重新挂载后自动重试渲染", () => {
		const error = muteConsoleError();
		captured.throwFor.add("message-boom");
		const viewProps = twoMessages();
		const { unmount } = render(<MessageListView {...viewProps} />);
		expect(document.querySelector('[data-entry-id="message-boom"] [data-message-render-failed]')).not.toBeNull();

		unmount();
		captured.throwFor.delete("message-boom");
		render(<MessageListView {...viewProps} />);

		expect(document.querySelector('[data-entry-id="message-boom"] [data-message-render-failed]')).toBeNull();
		expect(screen.getAllByTestId("full-message").map((node) => node.textContent)).toEqual([
			"message-ok",
			"message-boom",
		]);

		error.mockRestore();
	});

	it("同一行被复用给另一条消息时重新尝试渲染", () => {
		const error = muteConsoleError();
		captured.throwFor.add("message-a");
		const viewProps = props(true);
		const row = (id: string): ReturnType<typeof createConversationAgentMessage> =>
			createConversationAgentMessage({ id, text: id, blocks: [], renderKey: "shared-row" });
		viewProps.model.messages = [row("message-a")];
		const { rerender } = render(<MessageListView {...viewProps} />);
		expect(document.querySelector('[data-entry-id="message-a"] [data-message-render-failed]')).not.toBeNull();

		// renderKey 相同意味着 React 复用同一个行实例；id 变了就不再是原来那条消息。
		rerender(<MessageListView {...viewProps} model={{ ...viewProps.model, messages: [row("message-b")] }} />);

		expect(document.querySelector('[data-entry-id="message-b"] [data-message-render-failed]')).toBeNull();
		expect(screen.getAllByTestId("full-message").map((node) => node.textContent)).toEqual(["message-b"]);

		error.mockRestore();
	});

	it("分页窗口把 firstItemIndex 与向上加载回调交给虚拟列表，行内仍按数组位置计算", () => {
		const viewProps = props(true);
		render(<MessageListView {...viewProps} />);
		expect(captured.virtuosoProps?.firstItemIndex).toBe(0);
		expect(captured.virtuosoProps?.startReached).toBeUndefined();
		expect(captured.virtuosoProps?.heightEstimates).toEqual([expect.any(Number)]);
		resetCaptured();

		const loadEarlierHistory = vi.fn();
		const pagedModel = {
			...viewProps.model,
			firstItemIndex: 1_000_000,
			hasEarlierHistory: true,
			loadEarlierHistory,
		};
		render(<MessageListView {...viewProps} model={pagedModel as never} />);

		expect(captured.virtuosoProps?.firstItemIndex).toBe(1_000_000);
		// firstItemIndex 与逐个高度估算在 Virtuoso 4.18 叠加会算坏位置：分页模式不传估算。
		expect(captured.virtuosoProps?.heightEstimates).toBeUndefined();
		const startReached = captured.virtuosoProps?.startReached as ((index: number) => void) | undefined;
		expect(startReached).toEqual(expect.any(Function));
		startReached?.(1_000_000);
		expect(loadEarlierHistory).toHaveBeenCalledTimes(1);
		// 行回调收到的是带偏移的绝对索引，但传给 TemplateRow 的 index 必须回到 0 起的数组位置。
		expect(captured.messageItemProps[0]?.index).toBe(0);
		expect(captured.messageItemProps[0]?.isLastUserMessage).toBe(false);
	});
});

function usage(overrides: Pick<Usage, "input" | "output">): Usage {
	return {
		input: overrides.input,
		output: overrides.output,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: overrides.input + overrides.output,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

vi.mock("@astravia-org/theme-ui/chat/MessageFeedLayoutView", () => import("@astravia-org/theme-ui/chat/MessageFeedView"));
