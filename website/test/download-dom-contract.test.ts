// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { DOWNLOAD_VERSION } from "../src/pages/download";
import { renderPage } from "./render";

const download = renderPage("download");
const home = renderPage("home");

function countClass(html: string, name: string): number {
	return [...html.matchAll(/<[a-z][^>]*class="([^"]*)"/g)].filter((m) => m[1].split(/\s+/).includes(name)).length;
}

/**
 * 下载入口由运行时按系统与芯片改写，元素 id 改名不会有编译期报错。
 * 这里把组件依赖的锚点与「只出现一份安装包列表」钉住。
 */
describe("下载入口的 DOM 契约", () => {
	it("保留运行时写入的元素 id", () => {
		for (const id of ["dlPrimary", "dlPrimaryText", "dlPrimaryVersion", "dlOthersToggle", "dlOthers"]) {
			expect(download).toContain(`id="${id}"`);
		}
	});

	it("主下载按钮只有一处", () => {
		expect(countClass(download, "dl-primary")).toBe(1);
	});

	it("加入 TestFlight 公测只在左侧保留一处", () => {
		expect(countClass(download, "tf-cta")).toBe(1);
	});

	it("按目标网站结构呈现下载标题、其他版本与说明区块", () => {
		expect(download).toContain("下载 Astravia");
		expect(download).toContain("其他版本");
		expect(download).toContain("系统要求");
		expect(download).toContain("开始前准备一个模型");
		expect(download).toContain("安装提示");
		expect(download).toContain("更新");
	});

	it("补齐平台与手机端图标：主按钮、其他版本行与手机端卡片", () => {
		expect([...download.matchAll(/class="dlp-icon"/g)]).toHaveLength(1);
		expect([...download.matchAll(/class="dlp-row__icon"/g)]).toHaveLength(3);
		expect(download).toContain('class="dlp-mobile__icon"');
		expect(download).toContain('src="/logo-m.png"');
	});

	it("下载页不再使用服务商图标，但图标文件仍保留在 public", () => {
		for (const name of ["openai", "ollama", "kimi", "grok", "mistral", "doubao", "minimax", "zai"]) {
			expect(download).not.toContain(`/download/${name}.webp`);
			expect(existsSync(`public/download/${name}.webp`)).toBe(true);
		}
	});

	it("首页与页头都不挂安装包链接", () => {
		expect(home).not.toContain("releases/download");
		expect(home).toContain('href="/download"');
	});

	it("页面里所有产物链接与 DOWNLOAD_VERSION 一致", () => {
		const versioned = [
			...download.matchAll(/https:\/\/github\.com\/maomaochong-ai\/open-astravia\/releases\/download\/v([^/]+)\//g),
		].map((m) => m[1]);
		expect(versioned.length).toBeGreaterThan(0);
		expect(new Set(versioned)).toEqual(new Set([DOWNLOAD_VERSION]));
	});

	it("版本号只出现在下载页", () => {
		for (const page of ["about"] as const) {
			expect(renderPage(page)).not.toContain(DOWNLOAD_VERSION);
		}
		expect(home).not.toContain(DOWNLOAD_VERSION);
	});
});
