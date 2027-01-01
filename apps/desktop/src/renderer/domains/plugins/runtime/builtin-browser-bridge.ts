import type {
	PluginBrowserAction,
	PluginBrowserActionResult,
	PluginBrowserPageState,
	PluginBrowserSnapshot,
} from "@astravia-org/plugin-sdk";
import { activeSessionAtom, mountedActivityWorkspacesAtom, openUrlInActivityWorkspaceAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { normalizeBrowserOpenUrl } from "./browser-open-policy";

interface BuiltinWebviewElement extends HTMLElement {
	getURL(): string;
	getWebContentsId(): number;
	executeJavaScript<T = unknown>(code: string, userGesture?: boolean): Promise<T>;
	reload(): void;
	goBack(): void;
}

const BUILTIN_SESSION_ID = "builtin";

function resolveWorkspaceId(): string | null {
	const store = getDefaultStore();
	const active = store.get(activeSessionAtom);
	let routeCwd: string | null = null;
	try {
		const hash = window.location.hash.replace(/^#/, "");
		const queryStart = hash.indexOf("?");
		if (queryStart >= 0) {
			let value = new URLSearchParams(hash.slice(queryStart + 1)).get("cwd");
			if (value) {
				for (let i = 0; i < 3; i += 1) {
					const decoded = decodeURIComponent(value);
					if (decoded === value) break;
					value = decoded;
				}
				routeCwd = value;
			}
		}
	} catch {
		// Ignore malformed route parameters.
	}
	const desiredCwd = active?.cwd ?? routeCwd;
	const mounted = store.get(mountedActivityWorkspacesAtom);
	const mountedMatch =
		(desiredCwd ? mounted.find((workspace) => workspace.cwd === desiredCwd) : undefined) ?? mounted[0];
	if (mountedMatch) return mountedMatch.id;
	return desiredCwd ?? active?.cwd ?? null;
}
const WEBVIEW_WAIT_TIMEOUT_MS = 3_000;
const PAGE_WAIT_TIMEOUT_MS = 8_000;
const POLL_INTERVAL_MS = 80;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function findBuiltinWebview(): BuiltinWebviewElement | null {
	const candidates = Array.from(document.querySelectorAll<BuiltinWebviewElement>("webview"));
	const preferred =
		document.querySelector<BuiltinWebviewElement>('webview[partition="persist:astravia-browser"]') ?? candidates[0];
	return preferred ?? null;
}

async function waitForMountedWorkspace(): Promise<void> {
	const deadline = Date.now() + 2_500;
	while (Date.now() < deadline) {
		if (getDefaultStore().get(mountedActivityWorkspacesAtom).length > 0) return;
		await sleep(POLL_INTERVAL_MS);
	}
}

/**
 * 新挂载的 Electron <webview> 在 dom-ready 之前调用 executeJavaScript 会抛
 * "The WebView must be attached to the DOM and the dom-ready event emitted..."。
 * 这里用一次无副作用探针确认 guest 已真正可执行脚本，避免把就绪中的 webview 当成可用页面。
 */
async function isBuiltinWebviewReady(webview: BuiltinWebviewElement): Promise<boolean> {
	if (!webview.isConnected) return false;
	try {
		await webview.executeJavaScript("true", false);
		return true;
	} catch {
		return false;
	}
}

async function waitForBuiltinWebview(): Promise<BuiltinWebviewElement> {
	const deadline = Date.now() + WEBVIEW_WAIT_TIMEOUT_MS;
	let found = false;
	while (Date.now() < deadline) {
		const webview = findBuiltinWebview();
		if (webview) {
			found = true;
			if (await isBuiltinWebviewReady(webview)) return webview;
		}
		await sleep(POLL_INTERVAL_MS);
	}
	throw new Error(found ? "内置浏览器尚未就绪" : "内置浏览器尚未打开");
}

async function waitForPageUrl(
	webview: BuiltinWebviewElement,
	expectedUrl: string | null,
	previousUrl: string,
): Promise<void> {
	const deadline = Date.now() + PAGE_WAIT_TIMEOUT_MS;
	while (Date.now() < deadline) {
		const current = webview.getURL();
		if (current && current !== "about:blank") {
			if (!expectedUrl || current === expectedUrl || current.startsWith(expectedUrl)) return;
			if (previousUrl !== "about:blank" && current !== previousUrl) return;
			if (previousUrl === "about:blank") return;
		}
		await sleep(POLL_INTERVAL_MS);
	}
	const current = webview.getURL();
	if (current === "about:blank" || (expectedUrl && current === previousUrl)) {
		throw new Error("内置浏览器页面加载超时");
	}
}

const SNAPSHOT_SCRIPT = `(() => {
  const selector = 'button, a[href], input:not([type="hidden"]), textarea, select, [contenteditable="true"], [role="button"], [role="tab"], [role="menuitem"], [role="link"], [role="textbox"], [role="checkbox"], [role="switch"], [role="option"]';
  document.querySelectorAll('[data-astravia-browser-ref]').forEach((node) => node.removeAttribute('data-astravia-browser-ref'));
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const seen = new Set();
  const lines = [];
  let n = 0;
  for (const el of Array.from(document.querySelectorAll(selector))) {
    if (n >= 80) break;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) continue;
    if (rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') < 0.05) continue;
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'select' ? 'combobox' : (tag === 'input' || tag === 'textarea' || el.isContentEditable) ? 'textbox' : tag)).toLowerCase();
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || (el.innerText || el.textContent || '')).replace(/\\s+/g, ' ').trim().slice(0, 80);
    const value = (tag === 'input' || tag === 'textarea' || tag === 'select') ? String(el.value || '').slice(0, 60) : (el.isContentEditable ? (el.innerText || '').trim().slice(0, 60) : '');
    const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
    if (!label && !value && role !== 'textbox' && !el.isContentEditable) continue;
    const key = Math.round((rect.left + rect.width / 2) / 12) + ':' + Math.round((rect.top + rect.height / 2) / 12) + ':' + label.slice(0, 16);
    if (seen.has(key)) continue;
    seen.add(key);
    n += 1;
    const ref = '@e' + n;
    el.setAttribute('data-astravia-browser-ref', ref);
    const x = Math.max(0, Math.min(1000, Math.round((rect.left / vw) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round((rect.top / vh) * 1000)));
    let line = ref + ' [' + role + '] "' + label.replace(/"/g, '\\\\"') + '" @' + x + ',' + y;
    if (value) line += ' value="' + value.replace(/"/g, '\\\\"') + '"';
    if (disabled) line += ' disabled';
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) line += el.checked ? ' checked' : ' unchecked';
    lines.push(line);
  }
  const pageText = ((document.body && document.body.innerText) || '')
    .replace(/[ \\t]+/g, ' ')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim()
    .slice(0, 6000);
  return {
    url: location.href.slice(0, 8192),
    title: document.title.slice(0, 500),
    content: lines.length > 0 ? lines.join('\\n') : '(no interactive elements)',
    text: pageText,
  };
})()`;

function buildActionScript(action: PluginBrowserAction, cursorLabel: string | undefined): string {
	const actionJson = JSON.stringify(action);
	const labelJson = JSON.stringify(cursorLabel ?? "");
	return `(async () => {
  const action = ${actionJson};
  const cursorLabel = ${labelJson};
  const targetAttr = 'data-astravia-browser-ref';
  const findTarget = (target) => {
    if (!target) return null;
    if (target.startsWith('@')) return document.querySelector('[' + targetAttr + '="' + CSS.escape(target) + '"]');
    try { return document.querySelector(target); } catch { return null; }
  };
  const nativeSetter = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
  };
  const focusAndSelect = (el) => {
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
    try { el.focus({ preventScroll: true }); } catch {}
  };
  const writeValue = (el, value) => {
    if (el.isContentEditable) {
      el.textContent = value;
    } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      nativeSetter(el, value);
    } else {
      el.textContent = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const showPointer = (el, click) => {
    try {
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(window.innerWidth, rect.left + rect.width / 2));
      const y = Math.max(0, Math.min(window.innerHeight, rect.top + rect.height / 2));
      const id = '__astravia_browser_cursor__';
      document.getElementById(id)?.remove();
      const root = document.createElement('div');
      root.id = id;
      root.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;font-family:system-ui,sans-serif;';
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '-26 -14 96 112');
      svg.setAttribute('width', '40');
      svg.setAttribute('height', '46');
      svg.style.cssText = 'position:fixed;left:' + (x - 6) + 'px;top:' + (y - 5) + 'px;overflow:visible;filter:drop-shadow(0 4px 4px rgba(0,0,0,.35));';
      const outer = document.createElementNS(ns, 'polygon');
      outer.setAttribute('points', '-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0');
      outer.setAttribute('fill', '#ffffff');
      outer.setAttribute('stroke', '#ffffff');
      outer.setAttribute('stroke-width', '22');
      outer.setAttribute('stroke-linejoin', 'round');
      const inner = outer.cloneNode(true);
      inner.setAttribute('fill', '#0b0b0c');
      inner.setAttribute('stroke', '#0b0b0c');
      inner.setAttribute('stroke-width', '3');
      const group = document.createElementNS(ns, 'g');
      group.setAttribute('transform', 'scale(1.09 1)');
      group.append(outer, inner);
      svg.append(group);
      root.append(svg);
      if (click) {
        const ring = document.createElement('div');
        ring.style.cssText = 'position:fixed;left:' + (x - 18) + 'px;top:' + (y - 18) + 'px;width:36px;height:36px;border-radius:9999px;border:2px solid #22c55e;pointer-events:none;';
        root.append(ring);
        ring.animate([{ transform: 'scale(.25)', opacity: .95 }, { transform: 'scale(1.45)', opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.16,1,.3,1)' });
      }
      if (cursorLabel) {
        const tag = document.createElement('div');
        tag.textContent = '千里眼 · ' + cursorLabel;
        tag.style.cssText = 'position:fixed;left:' + (x + 18) + 'px;top:' + (y + 14) + 'px;max-width:180px;padding:3px 8px;border-radius:7px;background:#16a34a;border:1px solid rgba(255,255,255,.28);color:#fff;font-size:11px;font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 16px rgba(0,0,0,.3);';
        root.append(tag);
      }
      (document.body || document.documentElement).append(root);
      root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, delay: 1600, fill: 'forwards' });
      setTimeout(() => root.remove(), 2800);
    } catch {}
  };
  const clickTarget = (el, label) => {
    focusAndSelect(el);
    showPointer(el, true);
    el.click();
    return 'clicked ' + label;
  };
  const target = action.target ? findTarget(action.target) : null;
  switch (action.type) {
    case 'click':
      if (!target) throw new Error('Element not found: ' + action.target);
      return clickTarget(target, action.target);
    case 'fill':
      if (!target) throw new Error('Element not found: ' + action.target);
      focusAndSelect(target);
      showPointer(target, false);
      writeValue(target, action.value);
      return 'filled ' + action.target;
    case 'type':
      if (!target) throw new Error('Element not found: ' + action.target);
      focusAndSelect(target);
      showPointer(target, false);
      if (target.isContentEditable) writeValue(target, (target.textContent || '') + action.value);
      else if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') writeValue(target, String(target.value || '') + action.value);
      else writeValue(target, action.value);
      return 'typed ' + action.target;
    case 'select':
      if (!target) throw new Error('Element not found: ' + action.target);
      writeValue(target, action.value);
      return 'selected ' + action.target;
    case 'check':
      if (!target) throw new Error('Element not found: ' + action.target);
      if (Boolean(target.checked) !== Boolean(action.checked)) target.click();
      return 'checked ' + action.target;
    case 'press': {
      const el = document.activeElement || document.body;
      const key = action.key;
      const init = { key, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keypress', init));
      if (key === 'Enter') {
        const form = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.form : el.closest && el.closest('form');
        if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return 'pressed Enter'; }
        if (el.tagName === 'BUTTON') el.click();
      }
      el.dispatchEvent(new KeyboardEvent('keyup', init));
      return 'pressed ' + key;
    }
    case 'scroll': {
      const amount = typeof action.amount === 'number' ? action.amount : 500;
      const x = action.direction === 'left' ? -amount : action.direction === 'right' ? amount : 0;
      const y = action.direction === 'up' ? -amount : action.direction === 'down' ? amount : 0;
      window.scrollBy({ left: x, top: y, behavior: 'instant' });
      return 'scrolled ' + action.direction;
    }
    case 'wait':
      return 'waited';
    case 'back':
    case 'reload':
      return action.type;
    default:
      throw new Error('Unsupported browser action');
  }
})()`;
}

export class BuiltinBrowserAutomation {
	private revision = 0;

	constructor(private readonly allowedHosts: readonly string[]) {}

	async open(rawUrl: string): Promise<PluginBrowserPageState> {
		const url = normalizeBrowserOpenUrl(rawUrl, this.allowedHosts);
		const store = getDefaultStore();
		if (store.get(mountedActivityWorkspacesAtom).length === 0 && !findBuiltinWebview()) {
			// Settings and other non-workspace routes do not mount the activity panel; return to the
			// workspace surface so the built-in browser webview can actually exist.
			if (window.location.hash !== "#/") window.location.hash = "#/";
			await waitForMountedWorkspace();
		}
		const workspaceId = resolveWorkspaceId();
		if (!workspaceId) throw new Error("Cannot open browser without an active workspace");
		store.set(openUrlInActivityWorkspaceAtom, { workspaceId, url });
		const webview = await waitForBuiltinWebview();
		const previous = webview.getURL();
		await waitForPageUrl(webview, url, previous);
		await sleep(150);
		this.revision += 1;
		return this.pageState(webview);
	}

	async snapshot(_options?: { interactiveOnly?: boolean }): Promise<PluginBrowserSnapshot> {
		const webview = await waitForBuiltinWebview();
		let result: { url: string; title: string; content: string; text?: string } | undefined;
		// 页面跳转后正文可能还在渲染，空快照会让规划器误以为页面没有内容；短暂重试几次。
		for (let attempt = 0; attempt < 3; attempt += 1) {
			result = await this.execute<{ url: string; title: string; content: string; text?: string }>(
				webview,
				SNAPSHOT_SCRIPT,
				"snapshot",
			);
			const hasText =
				Boolean(result?.text?.trim()) ||
				Boolean(result?.content && !result.content.includes("(no interactive elements)"));
			if (hasText || attempt === 2) break;
			await sleep(250);
		}
		this.revision += 1;
		const url = this.normalizeUrl(result?.url) ?? this.normalizeUrl(webview.getURL()) ?? "about:blank";
		const interactive = result?.content ?? "(no interactive elements)";
		const pageText = result?.text?.trim();
		const content = pageText ? `${interactive}\n\nPage text:\n${pageText}` : interactive;
		return {
			sessionId: BUILTIN_SESSION_ID,
			revision: this.revision,
			url,
			...(result?.title ? { title: result.title } : {}),
			content,
		};
	}

	async act(
		action: PluginBrowserAction,
		options?: { snapshotRevision?: number; cursorLabel?: string },
	): Promise<PluginBrowserActionResult> {
		const webview = await waitForBuiltinWebview();
		if (action.type === "back") {
			webview.goBack();
			await sleep(450);
		} else if (action.type === "reload") {
			webview.reload();
			await sleep(650);
		} else if (action.type === "wait") {
			await sleep(Math.max(0, Math.min(8_000, action.milliseconds ?? 500)));
		} else {
			try {
				await this.execute<string>(webview, buildActionScript(action, options?.cursorLabel), "action");
			} catch (error) {
				// A click that navigates can destroy the execution context before the script resolves.
				if (action.type !== "click" && action.type !== "press") throw error;
			}
			await sleep(action.type === "click" || action.type === "press" ? 450 : 180);
		}
		this.revision += 1;
		const page = await this.pageState(webview);
		return { ...page, output: action.type };
	}

	private normalizeUrl(value: string | undefined): string | undefined {
		if (!value || value === "about:blank") return undefined;
		return value;
	}

	private async pageState(webview: BuiltinWebviewElement): Promise<PluginBrowserPageState> {
		let title: string | undefined;
		try {
			if (await isBuiltinWebviewReady(webview)) {
				const value = await webview.executeJavaScript<string>("document.title", false);
				if (typeof value === "string" && value.trim()) title = value.trim().slice(0, 500);
			}
		} catch {
			title = undefined;
		}
		return {
			sessionId: BUILTIN_SESSION_ID,
			revision: this.revision,
			url: webview.getURL() || "about:blank",
			...(title ? { title } : {}),
		};
	}

	private async execute<T>(webview: BuiltinWebviewElement, script: string, label: string): Promise<T> {
		try {
			return await webview.executeJavaScript<T>(script, true);
		} catch (error) {
			throw new Error(`内置浏览器${label}失败：${error instanceof Error ? error.message : String(error)}`, {
				cause: error,
			});
		}
	}
}

export function createBuiltinBrowserAutomation(allowedHosts: readonly string[]): BuiltinBrowserAutomation {
	return new BuiltinBrowserAutomation(allowedHosts);
}
