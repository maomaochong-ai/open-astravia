// @vitest-environment jsdom
import { activeSessionAtom, browserUrlByWorkspaceAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { createBuiltinBrowserAutomation } from "./builtin-browser-bridge";

interface FakeWebview extends HTMLElement {
	url: string;
	title: string;
	reloaded: number;
	scripts: string[];
	getURL(): string;
	getWebContentsId(): number;
	executeJavaScript<T = unknown>(code: string): Promise<T>;
	reload(): void;
	goBack(): void;
}

function installWebview(options: { readyDelayMs?: number; targetUrl?: string } = {}): FakeWebview {
	const element = document.createElement("webview") as unknown as FakeWebview;
	element.setAttribute("partition", "persist:astravia-browser");
	element.url = "about:blank";
	element.title = "Example";
	element.reloaded = 0;
	element.scripts = [];
	element.getURL = () => element.url;
	element.getWebContentsId = () => 42;
	let ready = options.readyDelayMs === undefined;
	if (options.readyDelayMs !== undefined) {
		setTimeout(() => {
			ready = true;
			if (options.targetUrl) element.url = options.targetUrl;
		}, options.readyDelayMs);
	}
	element.executeJavaScript = async <T = unknown>(code: string): Promise<T> => {
		element.scripts.push(code);
		if (!ready) {
			throw new Error(
				"The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.",
			);
		}
		if (code === "document.title") return element.title as unknown as T;
		if (code.includes("data-astravia-browser-ref") && code.includes("return {")) {
			return {
				url: element.url,
				title: element.title,
				content: '@e1 [button] "Search"',
			} as unknown as T;
		}
		return "clicked @e1" as unknown as T;
	};
	element.reload = () => {
		element.reloaded += 1;
	};
	element.goBack = () => {
		element.url = "https://example.com/previous";
	};
	document.body.append(element);
	return element;
}

const store = getDefaultStore();

afterEach(() => {
	document.body.innerHTML = "";
	store.set(activeSessionAtom, null);
	store.set(browserUrlByWorkspaceAtom, new Map());
});

describe("BuiltinBrowserAutomation", () => {
	it("opens a URL in the host built-in browser panel and waits for the webview page", async () => {
		const webview = installWebview();
		store.set(activeSessionAtom, { cwd: "/project", sessionPath: "", runtimeId: "runtime-1" });
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		setTimeout(() => {
			webview.url = "https://example.com/news?q=today";
		}, 20);
		const page = await automation.open("example.com/news?q=today");
		expect(page).toMatchObject({
			sessionId: "builtin",
			revision: 1,
			url: "https://example.com/news?q=today",
			title: "Example",
		});
		expect(store.get(browserUrlByWorkspaceAtom).get("/project")).toBe("https://example.com/news?q=today");
	});

	it("waits for a newly mounted webview to reach dom-ready before executing scripts", async () => {
		const webview = installWebview({ readyDelayMs: 40, targetUrl: "https://example.com/late" });
		store.set(activeSessionAtom, { cwd: "/project", sessionPath: "", runtimeId: "runtime-1" });
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		const page = await automation.open("example.com/late");
		expect(page.url).toBe("https://example.com/late");
		expect(webview.scripts.length).toBeGreaterThan(0);
	});

	it("rejects opening a host outside the plugin allowlist", async () => {
		installWebview();
		store.set(activeSessionAtom, { cwd: "/project", sessionPath: "", runtimeId: "runtime-1" });
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await expect(automation.open("https://other.example")).rejects.toThrow("not allowed");
	});

	it("takes interactive snapshots, clicks elements and reloads while bumping revisions", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		const snapshot = await automation.snapshot({ interactiveOnly: true });
		expect(snapshot).toMatchObject({
			sessionId: "builtin",
			revision: 1,
			url: "https://example.com/",
			content: '@e1 [button] "Search"',
		});
		const clicked = await automation.act({ type: "click", target: "@e1" }, { cursorLabel: "点击" });
		expect(clicked.revision).toBe(2);
		expect(clicked.output).toBe("click");
		expect(
			webview.scripts.some((script) => script.includes("__astravia_browser_cursor__") && script.includes("点击")),
		).toBe(true);
		await automation.act({ type: "reload" });
		expect(webview.reloaded).toBe(1);
	});

	it("reports a clear error when no built-in browser webview is mounted", async () => {
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await expect(automation.snapshot()).rejects.toThrow("尚未打开");
	});
});
