// @vitest-environment jsdom

import type { PluginContext } from "@astravia-org/plugin-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginVideoRef, VideoRepository } from "./video-repository";
import {
	setVideoUiRuntime,
	VideoHistoryPanel,
	VideoPreviewCard,
	VideoSwiper,
} from "./video-ui";

const hooks = vi.hoisted(() => ({
	isStreaming: false,
	attachment: null as { id: string } | null,
}));

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${Object.values(params).join(",")}` : key,
	}),
	useActiveConversation: () => ({
		isStreaming: hooks.isStreaming,
		sessionPath: "C:/sessions/11111111-1111-1111-1111-111111111111.json",
	}),
	usePromptAttachment: () => hooks.attachment,
}));

const v1: PluginVideoRef = {
	id: "v1",
	rootId: "v1",
	url: "astravia-media://local/v1",
	mimeType: "video/mp4",
};
const v2: PluginVideoRef = {
	id: "v2",
	rootId: "v1",
	url: "astravia-media://local/v2",
	mimeType: "video/mp4",
};

const previewFile = vi.fn();
const setPromptAttachment = vi.fn();
const notify = vi.fn();
const ctx = {
	ui: { previewFile, setPromptAttachment, notify },
} as unknown as PluginContext;

const repository: VideoRepository = {
	persist: vi.fn(),
	read: vi.fn(),
	lineage: vi.fn(),
	sessionLineages: vi.fn(),
};

const originalScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const originalScrollLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollLeft");
const originalScrollBy = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollBy");
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
const originalResizeObserver = globalThis.ResizeObserver;

class FakeResizeObserver {
	observe(): void {}
	disconnect(): void {}
}

beforeEach(() => {
	vi.clearAllMocks();
	hooks.isStreaming = false;
	hooks.attachment = null;
	setVideoUiRuntime(ctx, repository);
	Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: FakeResizeObserver });
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText: vi.fn(async () => undefined) },
	});
});

afterEach(() => {
	cleanup();
	for (const [name, descriptor] of [
		["scrollWidth", originalScrollWidth],
		["clientWidth", originalClientWidth],
		["scrollLeft", originalScrollLeft],
		["scrollBy", originalScrollBy],
		["scrollTo", originalScrollTo],
	] as const) {
		if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
		else Reflect.deleteProperty(HTMLElement.prototype, name);
	}
	Object.defineProperty(globalThis, "ResizeObserver", {
		configurable: true,
		value: originalResizeObserver,
	});
});

describe("VideoPreviewCard", () => {
	it("shows a skeleton while generating", () => {
		render(<VideoPreviewCard descriptor={{ type: "video-gen:preview", payload: {} }} pending message={{} as never} />);
		expect(screen.getByText("ui.videoSkeleton.processing")).toBeTruthy();
	});

	it("renders versions, opens a grouped preview, attaches edit context and copies the link", async () => {
		vi.mocked(repository.lineage).mockResolvedValue([v1, v2]);
		render(
			<VideoPreviewCard
				descriptor={{ type: "video-gen:preview", payload: { videos: [v2] } }}
				pending={false}
				message={{} as never}
			/>,
		);

		await waitFor(() => expect(screen.getAllByLabelText("ui.action.preview")).toHaveLength(2));
		fireEvent.click(screen.getAllByLabelText("ui.action.preview")[0]!);
		expect(previewFile).toHaveBeenCalledWith(
			{ url: v2.url, name: "v2.mp4", mimeType: "video/mp4" },
			[
				{ url: v2.url, name: "v2.mp4", mimeType: "video/mp4" },
				{ url: v1.url, name: "v1.mp4", mimeType: "video/mp4" },
			],
		);

		fireEvent.click(screen.getAllByTitle("ui.action.edit")[0]!);
		expect(setPromptAttachment).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "v2",
				instructions: [expect.stringContaining('sourceVideoId="v2"')],
			}),
		);

		fireEvent.click(screen.getAllByTitle("ui.action.copy")[0]!);
		await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(v2.url));
	});

	it("shows lineage versions with a leading skeleton while an edit version is generating", async () => {
		vi.mocked(repository.lineage).mockResolvedValue([v1, v2]);
		render(
			<VideoPreviewCard
				descriptor={{ type: "video-gen:preview", payload: { editingVideoId: "v2" } }}
				pending
				message={{} as never}
			/>,
		);
		expect(screen.getByText("ui.videoSkeleton.processing")).toBeTruthy();
		await waitFor(() => expect(screen.getAllByLabelText("ui.action.preview")).toHaveLength(2));
	});

	it("shows next/prev arrows for overflowing versions and scrolls by one view", async () => {
		const scrollBy = vi.fn();
		const scrollTo = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, value: 600 });
		Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 300 });
		Object.defineProperty(HTMLElement.prototype, "scrollLeft", { configurable: true, value: 0 });
		Object.defineProperty(HTMLElement.prototype, "scrollBy", { configurable: true, value: scrollBy });
		Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrollTo });

		render(<VideoSwiper versions={[v1, v2]} leadingSkeleton={false} attachedId={null} onEdit={vi.fn()} />);

		const next = await screen.findByLabelText("ui.swiper.next");
		fireEvent.click(next);
		expect(scrollBy).toHaveBeenCalledWith({ left: 300, behavior: "smooth" });
	});
});

describe("VideoHistoryPanel", () => {
	it("lists session lineages and opens grouped preview from a thumbnail", async () => {
		vi.mocked(repository.sessionLineages).mockResolvedValue([[v1, v2]]);
		render(<VideoHistoryPanel />);

		await screen.findByText("history.groupLabel:1");
		const previews = screen.getAllByLabelText("ui.action.preview");
		expect(previews.length).toBeGreaterThan(0);
		fireEvent.click(previews[0]!);
		expect(previewFile).toHaveBeenCalledWith(
			expect.objectContaining({ url: v2.url, name: "v2.mp4" }),
			expect.arrayContaining([
				expect.objectContaining({ url: v2.url }),
				expect.objectContaining({ url: v1.url }),
			]),
		);
	});

	it("shows the empty state when the session has no videos", async () => {
		vi.mocked(repository.sessionLineages).mockResolvedValue([]);
		render(<VideoHistoryPanel />);
		expect(await screen.findByText("history.empty.hasSession")).toBeTruthy();
	});
});
