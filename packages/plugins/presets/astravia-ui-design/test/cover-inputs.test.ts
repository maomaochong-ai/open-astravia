import { describe, expect, it } from "vitest";
import { coverInputsKey } from "../src/canvas/cover-inputs";
import { createRasterStore } from "../src/canvas/raster/store";
import { blob, MemoryPersistence } from "./raster-fakes";

const DESIGN = "/work/design.astd";

const frames = [
	{ id: "a", x: 0, y: 0, width: 1440, height: 900 },
	{ id: "b", x: 1600, y: 0, width: 390, height: 844 },
];

/** 两帧都截齐了基础层的位图库；封面的版本取自它（见 RasterStore.coverVersionOf）。 */
async function coveredStore() {
	const store = createRasterStore({ dpr: 2, persistence: new MemoryPersistence() });
	await store.open(DESIGN, frames);
	store.setStamps(new Map([["a", "s"], ["b", "s"]]));
	for (const frame of frames) {
		const rect = { x: 0, y: 0, width: frame.width, height: frame.height };
		store.commit({ persisted: true, frameId: frame.id, ratio: 1, index: 0, generation: 0, stamp: "s", rect, blob: blob(frame.id) });
	}
	return store;
}

describe("coverInputsKey", () => {
	it("stays the same across selection, pan, zoom and sharper tiles, none of which change the cover", async () => {
		const store = await coveredStore();
		const versionOf = (frameId: string) => store.coverVersionOf(frameId);
		const before = coverInputsKey(DESIGN, frames, versionOf);
		// 放大后补上的 2 倍块：封面只用半分辨率层与缩略层，它不该触发重新合成。
		const sharp = store.snapshot("a")?.layers.find((layer) => layer.ratio === 2)?.grid[0];
		if (sharp) store.commit({ persisted: true, frameId: "a", ratio: 2, index: 0, generation: 0, stamp: "s", rect: sharp, blob: blob("2x") });
		const copies = frames.map((entry) => ({ ...entry }));
		expect(coverInputsKey(DESIGN, copies, versionOf)).toBe(before);
	});

	it("changes when a frame's base layer is recaptured", async () => {
		const store = await coveredStore();
		const versionOf = (frameId: string) => store.coverVersionOf(frameId);
		const before = coverInputsKey(DESIGN, frames, versionOf);
		store.invalidate("b");
		const rect = { x: 0, y: 0, width: 390, height: 844 };
		store.commit({ persisted: true, frameId: "b", ratio: 1, index: 0, generation: 1, stamp: "s", rect, blob: blob("new") });
		expect(coverInputsKey(DESIGN, frames, versionOf)).not.toBe(before);
	});

	it("changes when a frame moves or is resized", () => {
		const versionOf = () => "1";
		const before = coverInputsKey(DESIGN, frames, versionOf);
		expect(coverInputsKey(DESIGN, [{ ...frames[0], x: 10 }, frames[1]], versionOf)).not.toBe(before);
		expect(coverInputsKey(DESIGN, [frames[0], { ...frames[1], height: 2000 }], versionOf)).not.toBe(before);
	});

	it("changes when a frame is added, removed or gets its first full base layer", () => {
		const versionOf = () => "1";
		const before = coverInputsKey(DESIGN, frames, versionOf);
		expect(coverInputsKey(DESIGN, frames.slice(0, 1), versionOf)).not.toBe(before);
		expect(coverInputsKey(DESIGN, [...frames, { id: "c", x: 0, y: 1000, width: 10, height: 10 }], versionOf)).not.toBe(
			before,
		);
		expect(coverInputsKey(DESIGN, frames, (frameId) => (frameId === "a" ? "1" : null))).not.toBe(before);
	});

	it("belongs to one design", () => {
		const versionOf = () => "1";
		expect(coverInputsKey("/work/other.astd", frames, versionOf)).not.toBe(coverInputsKey(DESIGN, frames, versionOf));
	});
});
