import type {
	PluginBrowserAction,
	PluginBrowserActionResult,
	PluginBrowserPageState,
	PluginBrowserSnapshot,
} from "@astravia-org/plugin-sdk";
import { activeSessionAtom, mountedActivityWorkspacesAtom, openUrlInActivityWorkspaceAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { normalizeBrowserOpenUrl } from "./browser-open-policy";

type BuiltinInputModifier = "shift" | "control" | "alt" | "meta";

interface BuiltinMouseInputEvent {
	type: "mouseMove" | "mouseDown" | "mouseUp" | "mouseWheel";
	x: number;
	y: number;
	button?: "left" | "middle" | "right";
	clickCount?: number;
	modifiers?: BuiltinInputModifier[];
	deltaX?: number;
	deltaY?: number;
	canScroll?: boolean;
}

interface BuiltinKeyboardInputEvent {
	type: "keyDown" | "keyUp" | "char" | "rawKeyDown";
	keyCode: string;
	modifiers?: BuiltinInputModifier[];
}

type BuiltinInputEvent = BuiltinMouseInputEvent | BuiltinKeyboardInputEvent;

type SendInputEvent = (event: BuiltinInputEvent) => Promise<void> | void;

interface BuiltinWebviewElement extends HTMLElement {
	getURL(): string;
	getWebContentsId(): number;
	executeJavaScript<T = unknown>(code: string, userGesture?: boolean): Promise<T>;
	reload(): void;
	goBack(): void;
	sendInputEvent?(event: BuiltinInputEvent): Promise<void> | void;
}

interface ParsedKeySpec {
	keyCode: string;
	char?: string;
	modifiers: BuiltinInputModifier[];
}

const KEY_ALIASES: Record<string, string> = {
	enter: "Enter",
	return: "Enter",
	tab: "Tab",
	esc: "Escape",
	escape: "Escape",
	space: "Space",
	spacebar: "Space",
	backspace: "Backspace",
	delete: "Delete",
	del: "Delete",
	insert: "Insert",
	home: "Home",
	end: "End",
	pageup: "PageUp",
	pagedown: "PageDown",
	arrowup: "Up",
	up: "Up",
	arrowdown: "Down",
	down: "Down",
	arrowleft: "Left",
	left: "Left",
	arrowright: "Right",
	right: "Right",
	plus: "Plus",
};

const SHIFTED_SYMBOLS: Record<string, string> = {
	"1": "!",
	"2": "@",
	"3": "#",
	"4": "$",
	"5": "%",
	"6": "^",
	"7": "&",
	"8": "*",
	"9": "(",
	"0": ")",
	"-": "_",
	"=": "+",
	"[": "{",
	"]": "}",
	"\\": "|",
	";": ":",
	"'": '"',
	",": "<",
	".": ">",
	"/": "?",
	"`": "~",
};

const MODIFIER_ALIASES: Record<string, BuiltinInputModifier> = {
	ctrl: "control",
	control: "control",
	alt: "alt",
	option: "alt",
	opt: "alt",
	shift: "shift",
	meta: "meta",
	cmd: "meta",
	command: "meta",
	win: "meta",
	super: "meta",
};

function parseKeySpec(spec: string): ParsedKeySpec {
	const trimmed = spec.trim();
	if (!trimmed) throw new Error("内置浏览器action失败：按键不能为空");
	const tokens =
		trimmed === "+"
			? ["+"]
			: trimmed
					.split("+")
					.map((token) => token.trim())
					.filter((token) => token.length > 0);
	if (trimmed.endsWith("+") && trimmed !== "+") tokens.push("+");
	if (tokens.length === 0) throw new Error("内置浏览器action失败：缺少按键");
	const modifiers: BuiltinInputModifier[] = [];
	let keyToken = "";
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index]!;
		const modifier = MODIFIER_ALIASES[token.toLowerCase()];
		if (modifier && (index < tokens.length - 1 || keyToken.length > 0)) {
			if (!modifiers.includes(modifier)) modifiers.push(modifier);
			continue;
		}
		keyToken = keyToken ? `${keyToken}+${token}` : token;
	}
	if (!keyToken || MODIFIER_ALIASES[keyToken.toLowerCase()]) {
		throw new Error("内置浏览器action失败：缺少按键");
	}
	const lower = keyToken.toLowerCase();
	let keyCode: string;
	let char: string | undefined;
	const alias = KEY_ALIASES[lower];
	if (alias) {
		keyCode = alias;
		if (alias === "Space") char = " ";
	} else if (/^f([1-9]|1\d|2[0-4])$/.test(lower)) {
		keyCode = lower.toUpperCase();
	} else if (keyToken.length === 1) {
		if (/[a-z]/i.test(keyToken)) {
			keyCode = keyToken.toUpperCase();
			char = modifiers.includes("shift") ? keyToken.toUpperCase() : keyToken.toLowerCase();
		} else if (/[0-9]/.test(keyToken)) {
			keyCode = keyToken;
			char = modifiers.includes("shift") ? (SHIFTED_SYMBOLS[keyToken] ?? keyToken) : keyToken;
		} else {
			keyCode = keyToken;
			char = modifiers.includes("shift") ? (SHIFTED_SYMBOLS[keyToken] ?? keyToken) : keyToken;
		}
	} else {
		keyCode = keyToken;
	}
	if (modifiers.includes("control") || modifiers.includes("alt") || modifiers.includes("meta")) char = undefined;
	return { keyCode, ...(char !== undefined ? { char } : {}), modifiers };
}

async function sendPointerClick(send: SendInputEvent, point: { x: number; y: number }): Promise<void> {
	await send({ type: "mouseMove", x: point.x, y: point.y });
	await send({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
	await send({ type: "mouseUp", x: point.x, y: point.y, button: "left", clickCount: 1 });
}

async function sendKeyPress(send: SendInputEvent, spec: ParsedKeySpec): Promise<void> {
	const modifiers = spec.modifiers.length > 0 ? spec.modifiers : undefined;
	await send({ type: "keyDown", keyCode: spec.keyCode, ...(modifiers ? { modifiers } : {}) });
	if (spec.char !== undefined) {
		await send({ type: "char", keyCode: spec.char, ...(modifiers ? { modifiers } : {}) });
	}
	await send({ type: "keyUp", keyCode: spec.keyCode, ...(modifiers ? { modifiers } : {}) });
}

function focusBuiltinWebview(webview: BuiltinWebviewElement): void {
	try {
		webview.focus?.();
	} catch {
		// Focusing the webview before it is attached can fail; input dispatch still proceeds.
	}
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
  const selector = 'button, a[href], input:not([type="hidden"]), textarea, select, [contenteditable="true"], [contenteditable=""], [role="button"], [role="tab"], [role="menuitem"], [role="link"], [role="textbox"], [role="checkbox"], [role="switch"], [role="option"], [role="combobox"], [role="searchbox"], [role="radio"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="slider"], [role="spinbutton"], [role="listbox"]';
  const targetAttr = 'data-astravia-browser-ref';
  const roots = [];
  const visitedRoots = new Set();
  const collectRoots = (root, depth) => {
    if (!root || visitedRoots.has(root) || depth > 8) return;
    visitedRoots.add(root);
    roots.push(root);
    let nodes = [];
    try { nodes = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : []; } catch { nodes = []; }
    for (const node of nodes) {
      if (node.shadowRoot) collectRoots(node.shadowRoot, depth + 1);
      const tag = node.tagName ? node.tagName.toLowerCase() : '';
      if (tag === 'iframe' || tag === 'frame') {
        try {
          const doc = node.contentDocument;
          if (doc) collectRoots(doc, depth + 1);
        } catch {}
      }
    }
  };
  collectRoots(document, 0);
  for (const root of roots) {
    try { root.querySelectorAll('[' + targetAttr + ']').forEach((node) => node.removeAttribute(targetAttr)); } catch {}
  }
  const vw = Math.max(1, window.innerWidth || 1);
  const vh = Math.max(1, window.innerHeight || 1);
  const seen = new Set();
  const lines = [];
  let n = 0;
  const frameOffsetOf = (el) => {
    let x = 0;
    let y = 0;
    let win = el.ownerDocument && el.ownerDocument.defaultView;
    let guard = 0;
    while (win && win !== window && guard < 8) {
      guard += 1;
      let frame = null;
      try { frame = win.frameElement; } catch { break; }
      if (!frame) break;
      const rect = frame.getBoundingClientRect();
      x += rect.left + (frame.clientLeft || 0);
      y += rect.top + (frame.clientTop || 0);
      win = frame.ownerDocument && frame.ownerDocument.defaultView;
    }
    return { x: x, y: y };
  };
  const textByIds = (el, ids) => {
    if (!ids) return '';
    const rootNode = el.getRootNode ? el.getRootNode() : document;
    const parts = [];
    for (const id of String(ids).split(/\\s+/)) {
      if (!id) continue;
      let ref = null;
      try {
        if (rootNode && typeof rootNode.getElementById === 'function') ref = rootNode.getElementById(id);
        if (!ref && el.ownerDocument) ref = el.ownerDocument.getElementById(id);
      } catch {}
      if (ref) parts.push(ref.innerText || ref.textContent || '');
    }
    return parts.join(' ');
  };
  scan: for (const root of roots) {
    let elements = [];
    try { elements = Array.from(root.querySelectorAll(selector)); } catch { elements = []; }
    for (const el of elements) {
      if (n >= 80) break scan;
      let rect;
      try { rect = el.getBoundingClientRect(); } catch { continue; }
      if (rect.width < 4 || rect.height < 4) continue;
      const view = el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : window;
      let style = null;
      try { style = view.getComputedStyle(el); } catch {}
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') < 0.05)) continue;
      if (el.hidden) continue;
      const offset = frameOffsetOf(el);
      const left = rect.left + offset.x;
      const top = rect.top + offset.y;
      const right = rect.right + offset.x;
      const bottom = rect.bottom + offset.y;
      if (right < 0 || bottom < 0 || left > vw || top > vh) continue;
      const tag = el.tagName.toLowerCase();
      const inputType = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
      const implicitRole = tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'select' ? 'combobox' :
        tag === 'input' ? (inputType === 'checkbox' ? 'checkbox' : inputType === 'radio' ? 'radio' : inputType === 'search' ? 'searchbox' : 'textbox') :
        (tag === 'textarea' || el.isContentEditable) ? 'textbox' : tag;
      const role = (el.getAttribute('role') || implicitRole).toLowerCase();
      const label = (
        el.getAttribute('aria-label') ||
        textByIds(el, el.getAttribute('aria-labelledby')) ||
        (el.labels && el.labels.length ? Array.from(el.labels).map((node) => node.innerText || node.textContent || '').join(' ') : '') ||
        el.getAttribute('title') ||
        el.getAttribute('placeholder') ||
        (el.innerText || el.textContent || '')
      ).replace(/\\s+/g, ' ').trim().slice(0, 80);
      const value = (tag === 'input' || tag === 'textarea' || tag === 'select') ? String(el.value || '').slice(0, 60) : (el.isContentEditable ? (el.innerText || '').trim().slice(0, 60) : '');
      const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
      if (!label && !value && role !== 'textbox' && role !== 'searchbox' && role !== 'combobox' && !el.isContentEditable) continue;
      const key = Math.round((left + rect.width / 2) / 12) + ':' + Math.round((top + rect.height / 2) / 12) + ':' + label.slice(0, 16);
      if (seen.has(key)) continue;
      seen.add(key);
      n += 1;
      const ref = '@e' + n;
      try { el.setAttribute(targetAttr, ref); } catch {}
      const x = Math.max(0, Math.min(1000, Math.round((left / vw) * 1000)));
      const y = Math.max(0, Math.min(1000, Math.round((top / vh) * 1000)));
      let line = ref + ' [' + role + '] "' + label.replace(/"/g, '\\\\"') + '" @' + x + ',' + y;
      if (value) line += ' value="' + value.replace(/"/g, '\\\\"') + '"';
      if (disabled) line += ' disabled';
      if (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) line += el.checked ? ' checked' : ' unchecked';
      else if (role === 'checkbox' || role === 'switch' || role === 'radio' || role === 'menuitemcheckbox' || role === 'menuitemradio') {
        const ariaChecked = el.getAttribute('aria-checked');
        if (ariaChecked === 'true') line += ' checked';
        else if (ariaChecked === 'false') line += ' unchecked';
        else if (ariaChecked === 'mixed') line += ' mixed';
      }
      if (tag === 'option' || role === 'option') {
        if (el.selected === true || el.getAttribute('aria-selected') === 'true') line += ' selected';
      } else if (el.getAttribute('aria-selected') === 'true') line += ' selected';
      const ariaExpanded = el.getAttribute('aria-expanded');
      if (ariaExpanded === 'true') line += ' expanded';
      else if (ariaExpanded === 'false') line += ' collapsed';
      lines.push(line);
    }
  }
  const blockTags = new Set(['address','article','aside','blockquote','br','dd','div','dl','dt','fieldset','figcaption','figure','footer','form','h1','h2','h3','h4','h5','h6','header','hr','li','main','nav','ol','p','pre','section','table','tbody','td','tfoot','th','thead','tr','ul']);
  const collectText = (node, win, depth) => {
    if (!node || depth > 80) return '';
    if (node.nodeType === 3) {
      const text = node.nodeValue || '';
      return text.trim() ? text : '';
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return '';
    let tag = '';
    let children = node.childNodes;
    if (node.nodeType === 1) {
      const el = node;
      tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'head') return '';
      if (el.hidden) return '';
      let style = null;
      try { style = win && win.getComputedStyle ? win.getComputedStyle(el) : null; } catch {}
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return '';
      if (tag === 'iframe' || tag === 'frame') {
        try {
          const doc = el.contentDocument;
          if (doc) return collectText(doc, doc.defaultView || win, depth + 1);
        } catch {}
        return '';
      }
      children = el.childNodes;
    } else if (node.nodeType === 9) {
      children = node.body ? node.body.childNodes : node.childNodes;
    }
    let out = '';
    if (node.nodeType === 1 && node.shadowRoot) out += collectText(node.shadowRoot, win, depth + 1);
    if (children) {
      for (const child of children) out += collectText(child, win, depth + 1);
    }
    if (tag && blockTags.has(tag)) out = '\\n' + out + '\\n';
    return out;
  };
  const pageText = collectText(document, window, 0)
    .replace(/\\r\\n?/g, '\\n')
    .replace(/[ \\t]+/g, ' ')
    .replace(/ *\\n */g, '\\n')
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

const VIEWPORT_POINT_SCRIPT = `(() => {
  const vw = Math.max(1, window.innerWidth || 1);
  const vh = Math.max(1, window.innerHeight || 1);
  return { x: Math.round(vw / 2), y: Math.round(vh / 2) };
})()`;

function buildActionScript(
	action: PluginBrowserAction,
	cursorLabel: string | undefined,
	mode: "default" | "locate" = "default",
): string {
	const actionJson = JSON.stringify(action);
	const labelJson = JSON.stringify(cursorLabel ?? "");
	const locateOnly = mode === "locate" ? "true" : "false";
	return `(async () => {
  const action = ${actionJson};
  const cursorLabel = ${labelJson};
  const locateOnly = ${locateOnly};
  const targetAttr = 'data-astravia-browser-ref';
  const collectRoots = () => {
    const roots = [];
    const seen = new Set();
    const visit = (root, depth) => {
      if (!root || seen.has(root) || depth > 8) return;
      seen.add(root);
      roots.push(root);
      let nodes = [];
      try { nodes = root.querySelectorAll ? Array.from(root.querySelectorAll('*')) : []; } catch {}
      for (const node of nodes) {
        if (node.shadowRoot) visit(node.shadowRoot, depth + 1);
        const tag = node.tagName ? node.tagName.toLowerCase() : '';
        if (tag === 'iframe' || tag === 'frame') {
          try {
            const doc = node.contentDocument;
            if (doc) visit(doc, depth + 1);
          } catch {}
        }
      }
    };
    visit(document, 0);
    return roots;
  };
  const findTarget = (target) => {
    if (!target) return null;
    for (const root of collectRoots()) {
      try {
        const selector = target.startsWith('@') ? '[' + targetAttr + '="' + CSS.escape(target) + '"]' : target;
        const found = root.querySelector(selector);
        if (found) return found;
      } catch {}
    }
    return null;
  };
  const frameOffsetOf = (el) => {
    let x = 0;
    let y = 0;
    let win = el.ownerDocument && el.ownerDocument.defaultView;
    let guard = 0;
    while (win && win !== window && guard < 8) {
      guard += 1;
      let frame = null;
      try { frame = win.frameElement; } catch { break; }
      if (!frame) break;
      const rect = frame.getBoundingClientRect();
      x += rect.left + (frame.clientLeft || 0);
      y += rect.top + (frame.clientTop || 0);
      win = frame.ownerDocument && frame.ownerDocument.defaultView;
    }
    return { x: x, y: y };
  };
  const nativeSetter = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
  };
  const scrollTargetIntoView = (el) => {
    try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
    let win = el.ownerDocument && el.ownerDocument.defaultView;
    let guard = 0;
    while (win && win !== window && guard < 8) {
      guard += 1;
      let frame = null;
      try { frame = win.frameElement; } catch { break; }
      if (!frame) break;
      try { frame.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
      win = frame.ownerDocument && frame.ownerDocument.defaultView;
    }
  };
  const focusAndSelect = (el) => {
    scrollTargetIntoView(el);
    try { el.focus({ preventScroll: true }); } catch {}
  };
  const elementCenter = (el) => {
    const rect = el.getBoundingClientRect();
    const offset = frameOffsetOf(el);
    const vw = Math.max(1, window.innerWidth || 1);
    const vh = Math.max(1, window.innerHeight || 1);
    const x = Math.max(0, Math.min(vw - 1, Math.round(rect.left + offset.x + rect.width / 2)));
    const y = Math.max(0, Math.min(vh - 1, Math.round(rect.top + offset.y + rect.height / 2)));
    return { x: x, y: y };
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
      const point = elementCenter(el);
      const x = point.x;
      const y = point.y;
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
  const deepActiveElement = () => {
    let active = document.activeElement;
    let guard = 0;
    while (active && guard < 8) {
      guard += 1;
      if (active.shadowRoot && active.shadowRoot.activeElement) {
        active = active.shadowRoot.activeElement;
        continue;
      }
      if (active.tagName === 'IFRAME') {
        try {
          const doc = active.contentDocument;
          if (doc && doc.activeElement) {
            active = doc.activeElement;
            continue;
          }
        } catch {}
      }
      break;
    }
    return active || document.body;
  };
  const target = action.target ? findTarget(action.target) : null;
  if (locateOnly) {
    if (!target) throw new Error('Element not found: ' + action.target);
    scrollTargetIntoView(target);
    showPointer(target, action.type === 'click');
    return elementCenter(target);
  }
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
      const el = deepActiveElement();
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
      const vw = Math.max(1, window.innerWidth || 1);
      const vh = Math.max(1, window.innerHeight || 1);
      let scroller = null;
      try { scroller = document.elementFromPoint(vw / 2, vh / 2); } catch {}
      while (scroller) {
        const style = window.getComputedStyle(scroller);
        const scrollableY = (style.overflowY === 'auto' || style.overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1;
        const scrollableX = (style.overflowX === 'auto' || style.overflowX === 'scroll') && scroller.scrollWidth > scroller.clientWidth + 1;
        if ((y !== 0 && scrollableY) || (x !== 0 && scrollableX)) {
          scroller.scrollBy({ left: x, top: y, behavior: 'instant' });
          return 'scrolled ' + action.direction;
        }
        scroller = scroller.parentElement;
      }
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
		if (options?.snapshotRevision !== undefined && options.snapshotRevision !== this.revision) {
			throw new Error(
				`页面快照已过期，请重新 snapshot（期望修订号 ${options.snapshotRevision}，当前为 ${this.revision}）`,
			);
		}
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
				await this.runAction(webview, action, options?.cursorLabel);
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

	private async runAction(
		webview: BuiltinWebviewElement,
		action: PluginBrowserAction,
		cursorLabel: string | undefined,
	): Promise<void> {
		const sendInputEvent =
			typeof webview.sendInputEvent === "function" ? webview.sendInputEvent.bind(webview) : undefined;
		if (!sendInputEvent) {
			await this.execute(webview, buildActionScript(action, cursorLabel), "action");
			return;
		}
		switch (action.type) {
			case "click": {
				const point = await this.locateTarget(webview, action, cursorLabel);
				focusBuiltinWebview(webview);
				await sendPointerClick(sendInputEvent, point);
				return;
			}
			case "fill":
			case "type": {
				try {
					const point = await this.locateTarget(webview, action, cursorLabel);
					focusBuiltinWebview(webview);
					await sendPointerClick(sendInputEvent, point);
				} catch {
					// Real pointer focus is best effort; the DOM action below still focuses and writes the value.
				}
				await this.execute(webview, buildActionScript(action, cursorLabel), "action");
				return;
			}
			case "press": {
				focusBuiltinWebview(webview);
				await sendKeyPress(sendInputEvent, parseKeySpec(action.key));
				return;
			}
			case "scroll": {
				const point = await this.viewportPoint(webview);
				focusBuiltinWebview(webview);
				const amount = typeof action.amount === "number" && Number.isFinite(action.amount) ? action.amount : 500;
				const deltaX = action.direction === "left" ? amount : action.direction === "right" ? -amount : 0;
				const deltaY = action.direction === "up" ? amount : action.direction === "down" ? -amount : 0;
				await sendInputEvent({
					type: "mouseWheel",
					x: point.x,
					y: point.y,
					deltaX,
					deltaY,
					canScroll: true,
				});
				return;
			}
			default:
				await this.execute(webview, buildActionScript(action, cursorLabel), "action");
		}
	}

	private async locateTarget(
		webview: BuiltinWebviewElement,
		action: PluginBrowserAction,
		cursorLabel: string | undefined,
	): Promise<{ x: number; y: number }> {
		const result = await this.execute<{ x?: unknown; y?: unknown }>(
			webview,
			buildActionScript(action, cursorLabel, "locate"),
			"action",
		);
		const x = typeof result?.x === "number" && Number.isFinite(result.x) ? Math.round(result.x) : undefined;
		const y = typeof result?.y === "number" && Number.isFinite(result.y) ? Math.round(result.y) : undefined;
		if (x === undefined || y === undefined) {
			throw new Error("内置浏览器action失败：未能定位目标坐标");
		}
		return { x, y };
	}

	private async viewportPoint(webview: BuiltinWebviewElement): Promise<{ x: number; y: number }> {
		const result = await this.execute<{ x?: unknown; y?: unknown }>(webview, VIEWPORT_POINT_SCRIPT, "action");
		const x = typeof result?.x === "number" && Number.isFinite(result.x) ? Math.round(result.x) : undefined;
		const y = typeof result?.y === "number" && Number.isFinite(result.y) ? Math.round(result.y) : undefined;
		if (x === undefined || y === undefined) {
			throw new Error("内置浏览器action失败：未能获取页面视口位置");
		}
		return { x, y };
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
