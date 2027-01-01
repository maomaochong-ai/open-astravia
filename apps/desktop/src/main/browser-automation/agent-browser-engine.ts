import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserAction } from "@astravia-org/capability-sdk";
import {
	BrowserProcessAbortedError,
	type BrowserProcessResult,
	type BrowserProcessRunner,
} from "./browser-process-runner.js";
import type {
	BrowserElementBox,
	BrowserEngine,
	BrowserEnginePageResult,
	BrowserEngineSession,
	BrowserPointerFeedback,
} from "./contracts.js";
import { BrowserAutomationError } from "./contracts.js";

const DEFAULT_OPERATION_TIMEOUT_MS = 120_000;
const MAX_SCREENSHOT_BYTES = 16 * 1024 * 1024;

function actionArguments(action: BrowserAction): string[] {
	switch (action.type) {
		case "click":
			return ["click", action.target];
		case "fill":
			return ["fill", action.target, action.value];
		case "type":
			return ["type", action.target, action.value];
		case "select":
			return ["select", action.target, action.value];
		case "check":
			return [action.checked ? "check" : "uncheck", action.target];
		case "press":
			return ["press", action.key];
		case "scroll":
			return ["scroll", action.direction, ...(action.amount === undefined ? [] : [String(action.amount)])];
		case "wait": {
			const value = action.target ?? (action.milliseconds === undefined ? undefined : String(action.milliseconds));
			if (value === undefined) {
				throw new BrowserAutomationError("invalid_request", "Wait action requires target or milliseconds");
			}
			return ["wait", value];
		}
		case "back":
			return ["back"];
		case "reload":
			return ["reload"];
	}
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function boxFromRecord(value: unknown): BrowserElementBox | undefined {
	if (value === null || typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	const x = finiteNumber(record.x);
	const y = finiteNumber(record.y);
	const width = finiteNumber(record.width ?? record.w);
	const height = finiteNumber(record.height ?? record.h);
	if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined;
	return { x, y, width, height };
}

function findBox(value: unknown, depth = 0): BrowserElementBox | undefined {
	if (depth > 4) return undefined;
	const direct = boxFromRecord(value);
	if (direct) return direct;
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = findBox(item, depth + 1);
			if (found) return found;
		}
		return undefined;
	}
	if (value !== null && typeof value === "object") {
		for (const nested of Object.values(value as Record<string, unknown>)) {
			const found = findBox(nested, depth + 1);
			if (found) return found;
		}
	}
	return undefined;
}

export function parseBrowserBoxOutput(output: string): BrowserElementBox | undefined {
	const trimmed = output.trim();
	if (!trimmed) return undefined;
	try {
		const found = findBox(JSON.parse(trimmed));
		if (found) return found;
	} catch {
		// Plain-text CLI output is parsed below.
	}
	const named =
		/x\s*[:=]\s*(-?\d+(?:\.\d+)?)[\s\S]*?y\s*[:=]\s*(-?\d+(?:\.\d+)?)[\s\S]*?(?:width|w)\s*[:=]\s*(-?\d+(?:\.\d+)?)[\s\S]*?(?:height|h)\s*[:=]\s*(-?\d+(?:\.\d+)?)/i.exec(
			trimmed,
		);
	if (named) {
		const [, x, y, width, height] = named.map(Number);
		if ([x, y, width, height].every((item) => Number.isFinite(item))) {
			return { x: x!, y: y!, width: width!, height: height! };
		}
	}
	const numbers = [...trimmed.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
	if (numbers.length >= 4 && numbers.slice(0, 4).every((item) => Number.isFinite(item))) {
		return { x: numbers[0]!, y: numbers[1]!, width: numbers[2]!, height: numbers[3]! };
	}
	return undefined;
}

function pointerOverlayScript(feedback: BrowserPointerFeedback): string {
	const label = JSON.stringify(feedback.label ?? "");
	const x = Math.round(feedback.point.x + feedback.point.width / 2);
	const y = Math.round(feedback.point.y + feedback.point.height / 2);
	const click = feedback.click ? "true" : "false";
	return `(() => {
  try {
    const id = "__astravia_browser_cursor__";
    document.getElementById(id)?.remove();
    const host = document.body || document.documentElement;
    if (!host) return;
    const X = ${x}, Y = ${y}, LABEL = ${label}, CLICK = ${click};
    const root = document.createElement("div");
    root.id = id;
    root.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;font-family:system-ui,sans-serif;";
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "-26 -14 96 112");
    svg.setAttribute("width", "40");
    svg.setAttribute("height", "46");
    svg.style.cssText = "position:fixed;left:" + (X - 6) + "px;top:" + (Y - 5) + "px;overflow:visible;filter:drop-shadow(0 4px 4px rgba(0,0,0,.35));";
    const outer = document.createElementNS(ns, "polygon");
    outer.setAttribute("points", "-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0");
    outer.setAttribute("fill", "#ffffff");
    outer.setAttribute("stroke", "#ffffff");
    outer.setAttribute("stroke-width", "22");
    outer.setAttribute("stroke-linejoin", "round");
    const inner = outer.cloneNode(true);
    inner.setAttribute("fill", "#0b0b0c");
    inner.setAttribute("stroke", "#0b0b0c");
    inner.setAttribute("stroke-width", "3");
    const group = document.createElementNS(ns, "g");
    group.setAttribute("transform", "scale(1.09 1)");
    group.append(outer, inner);
    svg.append(group);
    root.append(svg);
    if (CLICK) {
      const ring = document.createElement("div");
      ring.style.cssText = "position:fixed;left:" + (X - 18) + "px;top:" + (Y - 18) + "px;width:36px;height:36px;border-radius:9999px;border:2px solid #22c55e;pointer-events:none;";
      root.append(ring);
      ring.animate([{ transform: "scale(.25)", opacity: .95 }, { transform: "scale(1.45)", opacity: 0 }], { duration: 620, easing: "cubic-bezier(.16,1,.3,1)" });
    }
    if (LABEL) {
      const tag = document.createElement("div");
      tag.textContent = "千里眼 · " + LABEL;
      tag.style.cssText = "position:fixed;left:" + (X + 18) + "px;top:" + (Y + 14) + "px;max-width:180px;padding:3px 8px;border-radius:7px;background:#16a34a;border:1px solid rgba(255,255,255,.28);color:#fff;font-size:11px;font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 16px rgba(0,0,0,.3);";
      root.append(tag);
    }
    host.append(root);
    root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, delay: 1600, fill: "forwards" });
    setTimeout(() => root.remove(), 2800);
  } catch {}
})()`;
}

export class AgentBrowserEngine implements BrowserEngine {
	constructor(private readonly processRunner: BrowserProcessRunner) {}

	async navigate(session: BrowserEngineSession, url: string, signal?: AbortSignal): Promise<BrowserEnginePageResult> {
		const output = await this.execute(session, ["open", url], signal);
		return { ...(await this.currentPage(session, signal)), output };
	}

	async snapshot(
		session: BrowserEngineSession,
		interactiveOnly: boolean,
		signal?: AbortSignal,
	): Promise<BrowserEnginePageResult> {
		const output = await this.execute(session, ["snapshot", ...(interactiveOnly ? ["-i"] : [])], signal);
		return { ...(await this.currentPage(session, signal)), output };
	}

	async readText(session: BrowserEngineSession, signal?: AbortSignal): Promise<BrowserEnginePageResult> {
		const output = await this.execute(session, ["get", "text", "body"], signal);
		return { ...(await this.currentPage(session, signal)), output };
	}

	async screenshot(
		session: BrowserEngineSession,
		fullPage: boolean,
		signal?: AbortSignal,
	): Promise<BrowserEnginePageResult & { dataUrl: string }> {
		const directory = await mkdtemp(join(tmpdir(), "astravia-browser-shot-"));
		const screenshotPath = join(directory, "page.png");
		try {
			await this.execute(session, ["screenshot", screenshotPath, ...(fullPage ? ["--full-page"] : [])], signal);
			const file = await stat(screenshotPath);
			if (file.size > MAX_SCREENSHOT_BYTES) {
				throw new BrowserAutomationError("output_too_large", "Browser screenshot exceeds 16 MiB");
			}
			const data = await readFile(screenshotPath);
			return {
				...(await this.currentPage(session, signal)),
				dataUrl: `data:image/png;base64,${data.toString("base64")}`,
			};
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}

	async act(
		session: BrowserEngineSession,
		action: BrowserAction,
		signal?: AbortSignal,
	): Promise<BrowserEnginePageResult> {
		const output = await this.execute(session, actionArguments(action), signal);
		return { ...(await this.currentPage(session, signal)), output };
	}

	async elementBox(
		session: BrowserEngineSession,
		target: string,
		signal?: AbortSignal,
	): Promise<BrowserElementBox | undefined> {
		try {
			const output = await this.execute(session, ["get", "box", target], signal);
			return parseBrowserBoxOutput(output);
		} catch (error) {
			if (signal?.aborted) throw error;
			return undefined;
		}
	}

	async showPointer(
		session: BrowserEngineSession,
		feedback: BrowserPointerFeedback,
		signal?: AbortSignal,
	): Promise<void> {
		try {
			await this.execute(session, ["eval", pointerOverlayScript(feedback)], signal);
		} catch (error) {
			if (signal?.aborted) throw error;
		}
	}

	async close(session: BrowserEngineSession, signal?: AbortSignal): Promise<void> {
		await this.execute(session, ["close"], signal);
	}

	private async currentPage(session: BrowserEngineSession, signal?: AbortSignal): Promise<BrowserEnginePageResult> {
		const url = (await this.execute(session, ["get", "url"], signal)).trim();
		const title = (await this.execute(session, ["get", "title"], signal)).trim();
		return { url: url || "about:blank", title: title || undefined };
	}

	private async execute(
		session: BrowserEngineSession,
		command: readonly string[],
		signal?: AbortSignal,
	): Promise<string> {
		let result: BrowserProcessResult;
		try {
			result = await this.processRunner.run(
				"agent-browser",
				["--config", session.configPath, "--session", session.id, "--pin-tab", ...command],
				{ timeoutMs: DEFAULT_OPERATION_TIMEOUT_MS, signal },
			);
		} catch (error) {
			if (error instanceof BrowserProcessAbortedError) throw error;
			throw new BrowserAutomationError("engine_failed", "Browser engine failed to start", { cause: error });
		}
		if (result.exitCode !== 0) {
			const detail = result.stderr.trim().slice(-2_000);
			throw new BrowserAutomationError(
				"engine_failed",
				detail ? `Browser engine command failed: ${detail}` : "Browser engine command failed",
			);
		}
		return result.stdout;
	}
}
