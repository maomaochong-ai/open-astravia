import { describe, expect, it } from "vitest";
import { adoptScan, frameStamps, scanSourceMtimes } from "../src/canvas/raster/stamps";

const FILES = new Map([
	["frames/home.tsx", 100],
	["frames/login.tsx", 200],
	["components/Button.tsx", 300],
	["theme.css", 400],
	["node_modules/react/index.js", 500],
]);

describe("frameStamps", () => {
	it("stays the same when nothing changed, so a reopened canvas reuses its bitmaps", () => {
		expect(frameStamps(FILES, ["home", "login"])).toEqual(frameStamps(new Map(FILES), ["home", "login"]));
	});

	it("changes only the edited frame when its own file changes", () => {
		const before = frameStamps(FILES, ["home", "login"]);
		const after = frameStamps(new Map(FILES).set("frames/home.tsx", 101), ["home", "login"]);
		expect(after.get("home")).not.toBe(before.get("home"));
		expect(after.get("login")).toBe(before.get("login"));
	});

	it("changes every frame when a shared file changes", () => {
		const before = frameStamps(FILES, ["home", "login"]);
		const after = frameStamps(new Map(FILES).set("components/Button.tsx", 301), ["home", "login"]);
		expect(after.get("home")).not.toBe(before.get("home"));
		expect(after.get("login")).not.toBe(before.get("login"));
	});

	it("ignores files that are not design sources", () => {
		const before = frameStamps(FILES, ["home"]);
		expect(frameStamps(new Map(FILES).set("node_modules/react/index.js", 999), ["home"])).toEqual(before);
	});

	it("changes when a frame file appears or disappears", () => {
		const before = frameStamps(FILES, ["home"]);
		const without = new Map(FILES);
		without.delete("frames/home.tsx");
		expect(frameStamps(without, ["home"]).get("home")).not.toBe(before.get("home"));
	});
});

describe("scanSourceMtimes", () => {
	const listing = [
		{ path: "/d/frames/home.tsx", relPath: "frames/home.tsx" },
		{ path: "/d/theme.css", relPath: "theme.css" },
		{ path: "/d/node_modules/x.js", relPath: "node_modules/x.js" },
	];
	const fsWith = (list: () => Promise<typeof listing>) => ({
		listFilesRecursive: list,
		stat: async (path: string) => ({ modifiedAt: path.length }),
	});
	const scan = (list: () => Promise<typeof listing>) =>
		scanSourceMtimes(fsWith(list) as unknown as Parameters<typeof scanSourceMtimes>[0], "/d", () => false);

	it("reads the mtime of every source file", async () => {
		expect(await scan(async () => listing)).toEqual(
			new Map([
				["frames/home.tsx", "/d/frames/home.tsx".length],
				["theme.css", "/d/theme.css".length],
			]),
		);
	});

	// 拿一份空的或读失败的清单算指纹，每一帧都「变了」，整张画布要白白重截。
	it("reports nothing when the listing fails or comes back without any source", async () => {
		expect(await scan(() => Promise.reject(new Error("EBUSY")))).toBeNull();
		expect(await scan(async () => [])).toBeNull();
	});
});

describe("adoptScan", () => {
	const scanned = new Map([["frames/home.tsx", 100]]);

	it("uses what a scan read, and keeps the earlier listing when a later scan reads nothing", () => {
		expect(adoptScan(null, scanned)).toBe(scanned);
		expect(adoptScan(scanned, null)).toBeNull();
	});

	// 调度器等到指纹才开工：头一次就没读到的话，没缓存的帧会一直出不了图。
	it("still gives every frame a stamp when the very first scan reads nothing", () => {
		const first = adoptScan(null, null);
		expect(first).not.toBeNull();
		expect(frameStamps(first ?? new Map(), ["home"]).get("home")).toEqual(expect.any(String));
	});
});
