import { describe, expect, it } from "vitest";
import { openCanvasAfterWarmup } from "../src/astravia-design/auto-open";
import { pickDesignPaths } from "../src/astravia-design/discover";

function ref(relPath: string): { name: string; path: string; relPath: string } {
	const name = relPath.split("/").pop() ?? relPath;
	return { name, path: `/proj/${relPath}`, relPath };
}


describe("pickDesignPaths", () => {
	it("按 design.json 反推设计包目录并排序", () => {
		expect(
			pickDesignPaths([
				ref("b.astravia-design/design.json"),
				ref("a.astravia-design/design.json"),
				ref("a.astravia-design/frames/home.tsx"),
				ref("x.ts"),
			]).bundles,
		).toEqual(["/proj/a.astravia-design", "/proj/b.astravia-design"]);
	});

	it("旧格式文件单独归类，包内部的同名文件不算设计", () => {
		const picked = pickDesignPaths([
			ref("legacy.astravia-design"),
			ref("legacy.astravia-design-dir/frames/home.tsx"),
			ref("a.astravia-design/design.json"),
			ref("a.astravia-design/assets/inner.astravia-design"),
		]);
		expect(picked.bundles).toEqual(["/proj/a.astravia-design"]);
		expect(picked.legacyFiles).toEqual(["/proj/legacy.astravia-design"]);
	});
});

describe("openCanvasAfterWarmup", () => {
	it("画布代码取回后才打开面板，打开动画不再和 chunk 求值抢主线程", async () => {
		const order: string[] = [];
		let release: () => void = () => undefined;
		const warm = () =>
			new Promise<void>((resolve) => {
				release = () => {
					order.push("warm");
					resolve();
				};
			});
		const done = openCanvasAfterWarmup(warm, () => false, () => order.push("open"));
		expect(order).toEqual([]);
		release();
		await done;
		expect(order).toEqual(["warm", "open"]);
	});

	it("预热失败照样打开面板", async () => {
		let opened = false;
		await openCanvasAfterWarmup(
			() => Promise.reject(new Error("offline")),
			() => false,
			() => {
				opened = true;
			},
		);
		expect(opened).toBe(true);
	});

	it("预热期间会话已切走则不打开", async () => {
		let opened = false;
		await openCanvasAfterWarmup(
			() => Promise.resolve(),
			() => true,
			() => {
				opened = true;
			},
		);
		expect(opened).toBe(false);
	});
});
