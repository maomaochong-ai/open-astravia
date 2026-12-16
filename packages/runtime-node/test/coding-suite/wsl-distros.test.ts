import { describe, expect, it } from "vitest";
import { isInternalWslDistro, listWslDistros, parseWslDistroList } from "../../src/coding/host/wsl-distros.js";

describe("parseWslDistroList", () => {
	it("reads one name per line and drops client diagnostics", () => {
		expect(parseWslDistroList("Ubuntu-22.04\r\nDebian\r\nwsl: 检测到 localhost 代理配置\r\n\r\n")).toEqual([
			"Ubuntu-22.04",
			"Debian",
		]);
	});

	it("survives UTF-16LE read as single bytes", () => {
		// 没设 WSL_UTF8 时 wsl.exe 输出 UTF-16LE；按单字节读会得到字符间夹 NUL。
		expect(parseWslDistroList("U\0b\0u\0n\0t\0u\0\r\0\n\0")).toEqual(["Ubuntu"]);
	});
});

describe("isInternalWslDistro", () => {
	it("hides container-runtime machines", () => {
		expect(isInternalWslDistro("docker-desktop")).toBe(true);
		expect(isInternalWslDistro("podman-machine-default")).toBe(true);
		expect(isInternalWslDistro("Ubuntu-22.04")).toBe(false);
	});
});

describe("listWslDistros", () => {
	it("returns nothing outside Windows instead of throwing", () => {
		expect(listWslDistros({ platform: "darwin" })).toEqual([]);
	});

	it("treats a non-zero exit as 'no distributions installed'", () => {
		expect(listWslDistros({ platform: "win32", run: () => ({ status: 1, stdout: "" }) })).toEqual([]);
	});

	it("marks internal distributions", () => {
		expect(
			listWslDistros({
				platform: "win32",
				run: () => ({ status: 0, stdout: "Ubuntu\ndocker-desktop\n" }),
			}),
		).toEqual([
			{ name: "Ubuntu", internal: false },
			{ name: "docker-desktop", internal: true },
		]);
	});
});
