// @vitest-environment jsdom
import { activeSessionAtom, browserUrlByWorkspaceAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import { createBuiltinBrowserAutomation } from "./builtin-browser-bridge";

interface RecordedInputEvent {
	type: string;
	x?: number;
	y?: number;
	button?: string;
	clickCount?: number;
	deltaX?: number;
	deltaY?: number;
	canScroll?: boolean;
	keyCode?: string;
	modifiers?: string[];
}

interface FakeWebview extends HTMLElement {
	url: string;
	title: string;
	reloaded: number;
	scripts: string[];
	inputEvents: RecordedInputEvent[];
	focused: number;
	sendInputEvent?: (event: RecordedInputEvent) => Promise<void>;
	focus(): void;
	getURL(): string;
	getWebContentsId(): number;
	executeJavaScript<T = unknown>(code: string): Promise<T>;
	reload(): void;
	goBack(): void;
}

function installWebview(options: { readyDelayMs?: number; targetUrl?: string; realInput?: boolean } = {}): FakeWebview {
	const element = document.createElement("webview") as unknown as FakeWebview;
	element.setAttribute("partition", "persist:astravia-browser");
	element.url = "about:blank";
	element.title = "Example";
	element.reloaded = 0;
	element.scripts = [];
	element.inputEvents = [];
	element.focused = 0;
	element.getURL = () => element.url;
	element.getWebContentsId = () => 42;
	element.focus = () => {
		element.focused += 1;
	};
	if (options.realInput !== false) {
		element.sendInputEvent = async (event: RecordedInputEvent) => {
			element.inputEvents.push(event);
		};
	}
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
		if (code.includes("lines.length > 0") && code.includes("pageText")) {
			return {
				url: element.url,
				title: element.title,
				content: '@e1 [button] "Search"',
			} as unknown as T;
		}
		if (code.includes("const locateOnly = true;")) {
			return { x: 120, y: 80 } as unknown as T;
		}
		if (code.includes("Math.round(vw / 2)")) {
			return { x: 400, y: 300 } as unknown as T;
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

	it("dispatches trusted mouse events when clicking an element", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await automation.snapshot({ interactiveOnly: true });
		const result = await automation.act(
			{ type: "click", target: "@e1" },
			{ snapshotRevision: 1, cursorLabel: "点击" },
		);
		expect(result.output).toBe("click");
		expect(result.revision).toBe(2);
		expect(webview.focused).toBeGreaterThan(0);
		const locateScript = webview.scripts.find((script) => script.includes("const locateOnly = true;"));
		expect(locateScript).toBeDefined();
		expect(() => new Function(`return (${locateScript});`)).not.toThrow();
		expect(webview.inputEvents).toEqual([
			{ type: "mouseMove", x: 120, y: 80 },
			{ type: "mouseDown", x: 120, y: 80, button: "left", clickCount: 1 },
			{ type: "mouseUp", x: 120, y: 80, button: "left", clickCount: 1 },
		]);
	});

	it("dispatches real keyboard events for press", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		const first = await automation.act({ type: "press", key: "ctrl+a" });
		expect(first.output).toBe("press");
		expect(webview.inputEvents).toEqual([
			{ type: "keyDown", keyCode: "A", modifiers: ["control"] },
			{ type: "keyUp", keyCode: "A", modifiers: ["control"] },
		]);
		webview.inputEvents.length = 0;
		await automation.act({ type: "press", key: "a" });
		expect(webview.inputEvents).toEqual([
			{ type: "keyDown", keyCode: "A" },
			{ type: "char", keyCode: "a" },
			{ type: "keyUp", keyCode: "A" },
		]);
		webview.inputEvents.length = 0;
		await automation.act({ type: "press", key: "Shift+Enter" });
		expect(webview.inputEvents).toEqual([
			{ type: "keyDown", keyCode: "Enter", modifiers: ["shift"] },
			{ type: "keyUp", keyCode: "Enter", modifiers: ["shift"] },
		]);
	});

	it("dispatches trusted mouse wheel events for scroll", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		const result = await automation.act({ type: "scroll", direction: "down", amount: 300 });
		expect(result.output).toBe("scroll");
		expect(webview.inputEvents).toEqual([
			{ type: "mouseWheel", x: 400, y: 300, deltaX: 0, deltaY: -300, canScroll: true },
		]);
	});

	it("rejects actions that carry a stale snapshotRevision", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await automation.snapshot({ interactiveOnly: true });
		await expect(automation.act({ type: "click", target: "@e1" }, { snapshotRevision: 0 })).rejects.toThrow(
			"页面快照已过期，请重新 snapshot",
		);
		expect(webview.inputEvents).toEqual([]);
	});

	it("falls back to DOM click and keyboard events when real input is unavailable", async () => {
		const webview = installWebview({ realInput: false });
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await automation.snapshot({ interactiveOnly: true });
		const clicked = await automation.act({ type: "click", target: "@e1" });
		expect(clicked.output).toBe("click");
		expect(webview.inputEvents).toEqual([]);
		const clickScript = webview.scripts.find(
			(script) => script.includes("const locateOnly = false;") && script.includes("el.click()"),
		);
		expect(clickScript).toBeDefined();
		expect(clickScript).toContain("shadowRoot");
		expect(clickScript).toContain("contentDocument");
		expect(() => new Function(`return (${clickScript});`)).not.toThrow();
		await automation.act({ type: "press", key: "Enter" });
		expect(webview.scripts.some((script) => script.includes("new KeyboardEvent('keydown'"))).toBe(true);
		expect(webview.inputEvents).toEqual([]);
	});

	it("builds snapshots that traverse open shadow roots and same-origin iframes", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await automation.snapshot();
		const snapshotScript = webview.scripts.find(
			(script) => script.includes("lines.length > 0") && script.includes("pageText"),
		);
		expect(snapshotScript).toBeDefined();
		expect(snapshotScript).toContain("shadowRoot");
		expect(snapshotScript).toContain("contentDocument");
		expect(snapshotScript).toContain("frameElement");
		expect(snapshotScript).toContain("aria-labelledby");
		expect(snapshotScript).toContain("aria-selected");
		expect(snapshotScript).toContain("aria-expanded");
		expect(() => new Function(`return (${snapshotScript});`)).not.toThrow();
	});

	it("collects interactive elements and text from open shadow roots and same-origin iframes", async () => {
		const webview = installWebview();
		webview.url = "https://example.com/";
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await automation.snapshot();
		const snapshotScript = webview.scripts.find(
			(script) => script.includes("lines.length > 0") && script.includes("pageText"),
		);
		expect(snapshotScript).toBeDefined();
		document.body.innerHTML = "";
		const stubRect = (element: Element, rect: { left: number; top: number; width: number; height: number }) => {
			element.getBoundingClientRect = () =>
				({
					left: rect.left,
					top: rect.top,
					right: rect.left + rect.width,
					bottom: rect.top + rect.height,
					width: rect.width,
					height: rect.height,
					x: rect.left,
					y: rect.top,
					toJSON: () => ({}),
				}) as DOMRect;
		};
		const host = document.createElement("div");
		document.body.append(host);
		const shadow = host.attachShadow({ mode: "open" });
		const shadowButton = document.createElement("button");
		shadowButton.setAttribute("aria-label", "Shadow action");
		shadowButton.textContent = "Shadow action";
		stubRect(shadowButton, { left: 20, top: 30, width: 100, height: 30 });
		shadow.append(shadowButton);
		const iframe = document.createElement("iframe");
		stubRect(iframe, { left: 300, top: 200, width: 400, height: 300 });
		document.body.append(iframe);
		const frameDoc = iframe.contentDocument;
		expect(frameDoc).not.toBeNull();
		const frameButton = frameDoc!.createElement("button");
		frameButton.setAttribute("role", "combobox");
		frameButton.setAttribute("aria-expanded", "true");
		frameButton.textContent = "Inner action";
		stubRect(frameButton, { left: 10, top: 20, width: 80, height: 24 });
		frameDoc!.body.append(frameButton);
		const runSnapshot = new Function(`return (${snapshotScript});`) as () => {
			content: string;
			text: string;
		};
		const result = runSnapshot();
		expect(result.content).toContain('[button] "Shadow action"');
		expect(result.content).toMatch(/\[combobox\] "Inner action" @\d+,\d+ expanded/);
		expect(result.text).toContain("Shadow action");
		expect(result.text).toContain("Inner action");
	});

	it("reports a clear error when no built-in browser webview is mounted", async () => {
		const automation = createBuiltinBrowserAutomation(["example.com"]);
		await expect(automation.snapshot()).rejects.toThrow("尚未打开");
	});
});
