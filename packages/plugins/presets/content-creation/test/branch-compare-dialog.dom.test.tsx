// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BranchCompareDialog } from "../src/canvas/BranchCompareDialog";
import { createDefaultContentNodeData } from "../src/node/definitions";
import type { ContentAsset, ContentNode, ContentNodeKind } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, values?: Record<string, unknown>) =>
			values ? `${key}:${JSON.stringify(values)}` : key,
		locale: "zh",
	}),
}));

function node(id: string, kind: ContentNodeKind, data: Partial<ContentNode["data"]> = {}): ContentNode {
	return {
		id,
		kind,
		position: { x: 0, y: 0 },
		status: "succeeded",
		data: { ...createDefaultContentNodeData(kind), ...data },
	};
}

function asset(id: string, kind: ContentAsset["kind"]): ContentAsset {
	return {
		id,
		kind,
		name: id,
		mimeType: kind === "image" ? "image/png" : "video/mp4",
		createdAt: "2026-01-01T00:00:00.000Z",
	};
}

describe("BranchCompareDialog", () => {
	afterEach(() => {
		cleanup();
		document.body.innerHTML = "";
	});

	it("renders current and other branches side by side with previews and counts", () => {
		const nodes = [
			node("img-current", "image-generator", { assetId: "a1" }),
			node("vid-current", "video-generator", { assetId: "a2" }),
			node("img-other", "image-generator", { assetId: "a3" }),
			node("prompt-other", "prompt", { prompt: "旧稿镜头描述" }),
		];
		const assets = [asset("a1", "image"), asset("a2", "video"), asset("a3", "image")];
		const previews = new Map([
			["a1", "blob:a1"],
			["a2", "blob:a2"],
			["a3", "blob:a3"],
		]);
		const onLocateNode = vi.fn();
		render(
			<BranchCompareDialog
				branches={{ current: new Set(["img-current", "vid-current"]), other: new Set(["img-other"]) }}
				nodes={nodes}
				assets={assets}
				assetPreviewUrls={previews}
				onLocateNode={onLocateNode}
				onClose={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("branch-compare-dialog")).toBeTruthy();
		const currentColumn = screen.getByTestId("branch-compare-current");
		const otherColumn = screen.getByTestId("branch-compare-other");
		expect(currentColumn.querySelectorAll("li")).toHaveLength(2);
		expect(otherColumn.querySelectorAll("li")).toHaveLength(1);
		expect(screen.getByTestId("branch-compare-node-img-current").querySelector("img")?.getAttribute("src")).toBe(
			"blob:a1",
		);
		expect(screen.getByTestId("branch-compare-node-vid-current").querySelector("video")?.getAttribute("src")).toBe(
			"blob:a2",
		);
		expect(screen.getByText(/canvas\.branchCompare\.subtitle/).textContent).toContain('"current":2');
		expect(screen.getByText(/canvas\.branchCompare\.subtitle/).textContent).toContain('"other":1');

		fireEvent.click(screen.getByTestId("branch-compare-locate-img-other"));
		expect(onLocateNode).toHaveBeenCalledWith("img-other");
	});

	it("shows empty states, closes on Escape and backdrop click", () => {
		const onClose = vi.fn();
		render(
			<BranchCompareDialog
				branches={{ current: new Set<string>(), other: new Set<string>() }}
				nodes={[]}
				assets={[]}
				assetPreviewUrls={new Map()}
				onLocateNode={vi.fn()}
				onClose={onClose}
			/>,
		);
		expect(screen.getByText("canvas.branchCompare.emptyCurrent")).toBeTruthy();
		expect(screen.getByText("canvas.branchCompare.emptyOther")).toBeTruthy();
		fireEvent.keyDown(window, { key: "Escape" });
		expect(onClose).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByTestId("branch-compare-dialog"));
		expect(onClose).toHaveBeenCalledTimes(2);
		fireEvent.click(screen.getByTestId("branch-compare-close"));
		expect(onClose).toHaveBeenCalledTimes(3);
	});
});
