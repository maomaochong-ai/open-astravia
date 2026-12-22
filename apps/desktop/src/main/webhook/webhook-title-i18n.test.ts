import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASTRAVIA_HOME_ENV } from "@astravia/action-rpc";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 语言偏好走真实的 desktop-config-store，落在临时 ASTRAVIA_HOME 里；
// 只替换进程外的边界：Electron，以及真正把请求发给钉钉 / 飞书的 fetch。
vi.mock("electron", () => ({ app: { getSystemLocale: () => "en-US", getLocale: () => "en-US" } }));

const HAN = /[\u4e00-\u9fff]/;
const roots: string[] = [];
const previousHome = process.env[ASTRAVIA_HOME_ENV];
const sent: Array<{ url: string; body: Record<string, unknown> }> = [];

type Providers = {
	dingtalk: typeof import("./providers/dingtalk.js");
	feishu: typeof import("./providers/feishu.js");
};

const DINGTALK_URL = "https://oapi.dingtalk.com/robot/send?access_token=abcdef123456";
const FEISHU_URL = "https://open.feishu.cn/open-apis/bot/v2/hook/abcdef123456";

function endpoint(kind: "dingtalk" | "feishu") {
	const now = new Date().toISOString();
	return { id: "e1", kind, name: "bot", enabled: true, createdAt: now, updatedAt: now, hasSignSecret: false };
}

async function load(language: "en" | "zh"): Promise<Providers> {
	const home = mkdtempSync(join(tmpdir(), "astravia-webhook-i18n-"));
	roots.push(home);
	writeFileSync(join(home, "desktop-config.json"), JSON.stringify({ language }), "utf8");
	process.env[ASTRAVIA_HOME_ENV] = home;
	vi.resetModules();
	const { initAppLanguage } = await import("../i18n/index.js");
	initAppLanguage();
	return {
		dingtalk: await import("./providers/dingtalk.js"),
		feishu: await import("./providers/feishu.js"),
	};
}

async function sendDingtalk(p: Providers, message: Record<string, unknown>) {
	const result = await p.dingtalk.dingtalkProvider.send(
		endpoint("dingtalk"),
		{ webhookUrl: DINGTALK_URL },
		message as never,
	);
	expect(result).toEqual({ ok: true });
	return sent.at(-1)?.body ?? {};
}

async function sendFeishu(p: Providers, message: Record<string, unknown>) {
	const result = await p.feishu.feishuProvider.send(endpoint("feishu"), { webhookUrl: FEISHU_URL }, message as never);
	expect(result).toEqual({ ok: true });
	return sent.at(-1)?.body ?? {};
}

// 首次 import 要转译整个主进程模块图；每个用例又要 resetModules 重新读取随 ASTRAVIA_HOME 变化的路径，
// 所以先热身一次。provider 的依赖会在加载时初始化日志，因此热身之前必须先把 ASTRAVIA_HOME 指到临时目录，
// 否则这些副作用会落在用户真实的应用目录里。
beforeAll(async () => {
	const warmupHome = mkdtempSync(join(tmpdir(), "astravia-webhook-i18n-warmup-"));
	roots.push(warmupHome);
	process.env[ASTRAVIA_HOME_ENV] = warmupHome;
	await import("../i18n/index.js");
	await import("./providers/dingtalk.js");
	await import("./providers/feishu.js");
}, 60_000);

beforeEach(() => {
	sent.length = 0;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init: { body: string }) => {
			sent.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
			return { ok: true, status: 200, statusText: "OK", json: async () => ({ code: 0, errcode: 0 }) };
		}),
	);
});

afterEach(() => vi.unstubAllGlobals());

afterAll(() => {
	if (previousHome === undefined) delete process.env[ASTRAVIA_HOME_ENV];
	else process.env[ASTRAVIA_HOME_ENV] = previousHome;
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("webhook default title follows the app language", () => {
	it("sends DingTalk a titleless message with an English title and body heading, in English", async () => {
		const body = (await sendDingtalk(await load("en"), { text: "hello", level: "success" })) as {
			markdown: { title: string; text: string };
		};

		expect(body.markdown.title).toBe("✅ Notification");
		expect(body.markdown.text.startsWith("#### ✅ Notification")).toBe(true);
		expect(HAN.test(JSON.stringify(body))).toBe(false);
	});

	it("sends Feishu a titleless card with an English header, in English", async () => {
		const body = (await sendFeishu(await load("en"), { text: "hello", level: "error" })) as {
			card: { header: { title: { content: string } } };
		};

		expect(body.card.header.title.content).toBe("❌ Notification");
		expect(HAN.test(JSON.stringify(body))).toBe(false);
	});

	it("keeps the Chinese title, byte for byte, when the saved language is Chinese", async () => {
		const p = await load("zh");
		const ding = (await sendDingtalk(p, { text: "hello", level: "warn" })) as {
			markdown: { title: string; text: string };
		};
		const feishu = (await sendFeishu(p, { text: "hello", level: "info" })) as {
			card: { header: { title: { content: string } } };
		};

		expect(ding.markdown.title).toBe("⚠️ 消息推送");
		expect(ding.markdown.text.startsWith("#### ⚠️ 消息推送")).toBe(true);
		expect(feishu.card.header.title.content).toBe("消息推送");
	});

	it("never replaces a title the sender provided", async () => {
		const p = await load("en");
		const ding = (await sendDingtalk(p, { title: "Build finished", text: "ok", level: "success" })) as {
			markdown: { title: string };
		};
		const feishu = (await sendFeishu(p, { title: "构建完成", text: "ok", level: "success" })) as {
			card: { header: { title: { content: string } } };
		};

		expect(ding.markdown.title).toBe("✅ Build finished");
		expect(feishu.card.header.title.content).toBe("✅ 构建完成");
	});

	it("puts the DingTalk keyword in front of the translated title", async () => {
		const p = await load("en");
		const result = await p.dingtalk.dingtalkProvider.send(
			{ ...endpoint("dingtalk"), dingtalk: { keyword: "Astravia" } },
			{ webhookUrl: DINGTALK_URL },
			{ text: "hello", level: "info" } as never,
		);
		const body = sent.at(-1)?.body as { markdown: { title: string } };

		expect(result).toEqual({ ok: true });
		expect(body.markdown.title).toBe("[Astravia] Notification");
	});
});
