// @vitest-environment jsdom
import type { RuntimeRecalledQueuedMessage } from "@astravia/runtime-core";
import { conversationFeedAtom } from "@shared/store/atoms";
import { createConversationFeedState } from "@shared/store/chat-atoms";
import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import { buildBrowserCaptureContext } from "../../../../shared/browser-capture";
import { buildRecalledComposerDraft } from "./queue-recall";

describe("buildRecalledComposerDraft", () => {
	it("rebuilds a kernel-only recall from prompt refs, attachments and images", () => {
		const store = createStore();
		const recalled: RuntimeRecalledQueuedMessage = {
			id: "q1",
			messageId: "m1",
			text: "看看这个文件",
			promptRef: { kind: "skill", name: "review" },
			attachments: [
				{ kind: "file", path: "src/a.ts" },
				{ kind: "image", path: "shot.png" },
			],
			images: [{ type: "image", data: "AAA", mimeType: "image/png" }],
		};

		const draft = buildRecalledComposerDraft("runtime-1", recalled, store);

		expect(draft.segments[0]).toEqual({ kind: "skill", name: "review" });
		expect(draft.segments).toEqual(
			expect.arrayContaining([
				{ kind: "file", path: "src/a.ts", isDirectory: false },
				{ kind: "image", path: "shot.png" },
			]),
		);
		expect(draft.attachedImages).toHaveLength(1);
		expect(draft.text).toContain("看看这个文件");
	});

	it("drops the browser-capture copy of an inline image instead of attaching it twice", () => {
		// 截图在 PromptRequest.images 前段带了一份副本，撤回时只恢复独立附图。
		const store = createStore();
		const capture = {
			version: 1 as const,
			id: "c1",
			imagePath: "shot.png",
			url: "https://example.com",
			title: "Example",
			mode: "region" as const,
			width: 10,
			height: 10,
			viewport: { width: 100, height: 100 },
			rect: { x: 0, y: 0, width: 10, height: 10 },
			note: "",
		};
		const recalled: RuntimeRecalledQueuedMessage = {
			id: "q1",
			text: "看这张图",
			images: [
				{ type: "image", data: "SHOT", mimeType: "image/png" },
				{ type: "image", data: "EXTRA", mimeType: "image/png" },
			],
			context: [buildBrowserCaptureContext([capture], "m1")],
		};

		const draft = buildRecalledComposerDraft("runtime-1", recalled, store);

		expect(draft.browserCaptures.map((item) => item.imagePath)).toEqual(["shot.png"]);
		expect(draft.attachedImages.map((image) => image.data)).toEqual(["EXTRA"]);
	});

	it("prefers the queued feed snapshot so editor-only metadata survives the recall", () => {
		const store = createStore();
		store.set(conversationFeedAtom, {
			...createConversationFeedState("runtime-1"),
			queuedUsers: [
				{
					id: "m1",
					kind: "user",
					role: "user",
					turnId: "turn-pending",
					authorId: "user",
					deliveryPhase: "pending",
					text: "带截图的原话",
					inputSegments: [
						{ kind: "text", text: "带截图的原话" },
						{ kind: "file", path: "src/a.ts", isDirectory: false },
					],
					appshot: {
						id: "appshot-1",
						appName: "Editor",
						windowTitle: "a.ts",
						documentPath: null,
						imagePath: "appshot.png",
						iconPath: null,
						textPath: "appshot.txt",
						capturedAt: 0,
					},
				},
			],
		});
		const recalled: RuntimeRecalledQueuedMessage = {
			id: "q1",
			messageId: "m1",
			text: "kernel 里的简版",
		};

		const draft = buildRecalledComposerDraft("runtime-1", recalled, store);

		expect(draft.text).toContain("带截图的原话");
		expect(draft.segments).toEqual([
			{ kind: "text", text: "带截图的原话" },
			{ kind: "file", path: "src/a.ts", isDirectory: false },
		]);
		expect(draft.appshot?.imagePath).toBe("appshot.png");
		// 撤回后前端排队快照必须一起消失，否则抽屉里会留下一条已经不在内核的幽灵。
		expect(store.get(conversationFeedAtom).queuedUsers).toEqual([]);
	});
});
