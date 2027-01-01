// @vitest-environment jsdom

import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	useParams: () => ({ path: encodeURIComponent("C:/sessions/worker.jsonl") }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { useSessionViewerPageModel } = await import("./useSessionViewerPageModel");
const { clearViewerPreviewCache, setViewerPreview } = await import("../services/viewer-preview-cache");

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((settle) => {
		resolve = settle;
	});
	return { promise, resolve };
}

beforeEach(() => {
	vi.clearAllMocks();
	clearViewerPreviewCache();
});

describe("useSessionViewerPageModel", () => {
	it("paints the tail preview first, then replaces it with the full history and subscribes", async () => {
		const tail = deferred<{ history: []; truncated: boolean }>();
		const full = deferred<{ history: [] }>();
		const order: string[] = [];
		const unsubscribe = vi.fn();
		const openViewerTail = vi.fn(() => {
			order.push("tail");
			return tail.promise;
		});
		const openViewer = vi.fn(() => {
			order.push("full");
			return full.promise;
		});
		const subscribeViewer = vi.fn(async () => {
			order.push("subscribe");
			return unsubscribe;
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { session: { openViewerTail, openViewer, subscribeViewer } },
		});

		const { result, unmount } = renderHook(() => useSessionViewerPageModel());
		expect(openViewerTail).toHaveBeenCalledWith("C:/sessions/worker.jsonl");
		expect(openViewer).not.toHaveBeenCalled();

		tail.resolve({ history: [], truncated: true });
		await waitFor(() => expect(openViewer).toHaveBeenCalledWith("C:/sessions/worker.jsonl"));
		expect(result.current.messages).toEqual([]);

		full.resolve({ history: [] });
		await waitFor(() => expect(subscribeViewer).toHaveBeenCalledWith("C:/sessions/worker.jsonl", expect.any(Function)));
		expect(order).toEqual(["tail", "full", "subscribe"]);

		unmount();
		expect(unsubscribe).toHaveBeenCalled();
	});

	it("maps a missing historical session file to a friendly localized error", async () => {
		const openViewerTail = vi.fn(async () => ({ history: [], truncated: true }));
		const openViewer = vi.fn(async () => {
			throw new Error("No runtime session history reader supports C:/sessions/old.conversation.jsonl");
		});
		const subscribeViewer = vi.fn();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { session: { openViewerTail, openViewer, subscribeViewer } },
		});
		const { result, unmount } = renderHook(() => useSessionViewerPageModel());
		await waitFor(() => expect(result.current.error).toBe("sessionViewer.error.missingRecord"));
		expect(openViewer).toHaveBeenCalledWith("C:/sessions/worker.jsonl");
		expect(subscribeViewer).not.toHaveBeenCalled();
		unmount();
	});

	it("uses a complete cached preview as-is and only subscribes for changes", async () => {
		const unsubscribe = vi.fn();
		const openViewerTail = vi.fn();
		const openViewer = vi.fn();
		const subscribeViewer = vi.fn(async () => unsubscribe);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { session: { openViewerTail, openViewer, subscribeViewer } },
		});
		setViewerPreview("C:/sessions/worker.jsonl", [{ id: "cached" } as never], { complete: true });

		const { result, unmount } = renderHook(() => useSessionViewerPageModel());
		expect(result.current.messages).toEqual([{ id: "cached" }]);
		await waitFor(() => expect(subscribeViewer).toHaveBeenCalledWith("C:/sessions/worker.jsonl", expect.any(Function)));
		expect(openViewerTail).not.toHaveBeenCalled();
		expect(openViewer).not.toHaveBeenCalled();

		unmount();
		expect(unsubscribe).toHaveBeenCalled();
	});
});
