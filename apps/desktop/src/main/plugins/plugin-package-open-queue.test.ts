import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { PluginPackageOpenQueue } from "./plugin-package-open-queue.js";

describe("PluginPackageOpenQueue", () => {
	it("holds packages opened during startup and announces them once Desktop is ready", () => {
		const queue = new PluginPackageOpenQueue();
		const delivered: string[][] = [];
		queue.enqueueFromArgv(["electron.exe", "app.js", "C:/Downloads/one.astraviapkg", "C:/Downloads/two.astraviapkg"]);

		queue.connect(() => delivered.push(queue.take()));

		expect(delivered).toEqual([["C:/Downloads/one.astraviapkg", "C:/Downloads/two.astraviapkg"]]);
		expect(queue.take()).toEqual([]);
	});

	it("announces a package opened while Desktop is running and keeps it until it is taken", () => {
		const queue = new PluginPackageOpenQueue();
		let announcements = 0;
		queue.connect(() => {
			announcements += 1;
		});
		expect(announcements).toBe(0);

		expect(queue.enqueue("/Downloads/demo.astraviapkg")).toBe(true);
		expect(queue.enqueue("/Downloads/demo.astraviapkg")).toBe(true);

		expect(announcements).toBe(2);
		expect(queue.take()).toEqual(["/Downloads/demo.astraviapkg"]);
	});

	it("accepts file URLs and ignores anything that is not a plugin package", () => {
		const queue = new PluginPackageOpenQueue();
		const path = process.platform === "win32" ? "C:\\my plugins\\demo.astraviapkg" : "/my plugins/demo.astraviapkg";
		expect(queue.enqueue(pathToFileURL(path).href)).toBe(true);
		expect(queue.enqueue("/Downloads/demo.zip")).toBe(false);
		expect(queue.take()).toEqual([path]);
	});
});
