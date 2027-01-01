import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	DesktopAction,
	DesktopCloseAppInput,
	DesktopCloseAppResult,
	DesktopElement,
	DesktopElementSnapshotInput,
	DesktopLaunchAppInput,
	DesktopLaunchAppResult,
	DesktopPermissionRequestInput,
	DesktopPermissionRequestResult,
	DesktopPermissionStatus,
	DesktopScreenSnapshotInput,
	DesktopTarget,
} from "@astravia-org/capability-sdk";
import { type DesktopControlEngine, DesktopControlError } from "./contracts.js";
import { cursorMetaForAction, scheduleCursorOverlayHide, showCursorOverlay } from "./cursor-overlay.js";

const MAX_TYPE_TEXT_LENGTH = 20_000;
const MAX_SCROLL_CLICKS = 40;
const MAX_WAIT_MS = 4_000;
const COMMAND_TIMEOUT_MS = 20_000;

export interface LinuxCommandResult {
	readonly stdout: Buffer;
	readonly stderr: Buffer;
}

export type LinuxCommandRunner = (
	file: string,
	args: readonly string[],
	options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
) => Promise<LinuxCommandResult>;

function defaultRunner(
	file: string,
	args: readonly string[],
	options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<LinuxCommandResult> {
	return new Promise((resolve, reject) => {
		execFile(
			file,
			[...args],
			{
				encoding: "buffer",
				maxBuffer: 32 * 1024 * 1024,
				timeout: options?.timeoutMs ?? COMMAND_TIMEOUT_MS,
				signal: options?.signal,
			},
			(error, stdout, stderr) => {
				if (error) reject(error);
				else resolve({ stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) });
			},
		);
	});
}

function invalid(message: string): never {
	throw new DesktopControlError("invalid_request", message);
}

function clampGrid(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${field} 必须是有限数字`);
	return Math.max(0, Math.min(1000, Math.round(value)));
}

function normalizePoint(value: unknown, field: string): { x: number; y: number } {
	if (typeof value !== "object" || value === null) invalid(`${field} 必须是坐标点`);
	const record = value as { x?: unknown; y?: unknown };
	return { x: clampGrid(record.x, `${field}.x`), y: clampGrid(record.y, `${field}.y`) };
}

function normalizeKeyCombo(raw: unknown): string {
	if (typeof raw !== "string") invalid("按键组合必须是字符串");
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed || trimmed.length > 64) invalid("按键组合不合法");
	const parts: string[] = [];
	for (const token of trimmed.split("+")) {
		const part = token.trim();
		if (!part) continue;
		const mapped =
			part === "cmd" || part === "command" || part === "meta" || part === "win" || part === "windows"
				? "super"
				: part === "control"
					? "ctrl"
					: part === "option"
						? "alt"
						: part === "return"
							? "Return"
							: part === "escape" || part === "esc"
								? "Escape"
								: part;
		parts.push(mapped);
	}
	if (parts.length === 0) invalid("按键组合不合法");
	return parts.join("+");
}

function normalizeText(value: unknown): string {
	if (typeof value !== "string" || value.length === 0) invalid("输入文本不能为空");
	if (value.length > MAX_TYPE_TEXT_LENGTH) invalid(`输入文本超过 ${MAX_TYPE_TEXT_LENGTH} 字符上限`);
	return value;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DesktopControlError("engine_failed", "操作已取消"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(new DesktopControlError("engine_failed", "操作已取消"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export interface LinuxDesktopControlEngineOptions {
	readonly run?: LinuxCommandRunner;
	readonly env?: NodeJS.ProcessEnv;
	readonly launchDetached?: (file: string, args: readonly string[]) => Promise<boolean>;
}

/**
 * Linux/X11 兜底引擎：通过 xdotool 执行鼠标/键盘动作，通过 gnome-screenshot、
 * scrot、ImageMagick import 或 grim 抓屏。Wayland 会话依赖 XWayland 对 xdotool 的兼容；
 * 无法取得 X11 能力时权限状态明确报告不支持，Farsight 仍可使用自有窗口与浏览器操控。
 */
export class LinuxDesktopControlEngine implements DesktopControlEngine {
	private readonly run: LinuxCommandRunner;
	private readonly env: NodeJS.ProcessEnv;
	private readonly launchDetached: (file: string, args: readonly string[]) => Promise<boolean>;
	private capabilities?: Promise<{ xdotool: boolean; capture: string | null; display: boolean }>;

	constructor(options: LinuxDesktopControlEngineOptions = {}) {
		this.run = options.run ?? defaultRunner;
		this.env = options.env ?? process.env;
		this.launchDetached =
			options.launchDetached ??
			((file, args) => {
				try {
					const child = spawn(file, [...args], { detached: true, stdio: "ignore" });
					child.unref();
					return Promise.resolve(true);
				} catch {
					return Promise.resolve(false);
				}
			});
	}

	async elementSnapshot(
		_input: DesktopElementSnapshotInput,
		_signal?: AbortSignal,
	): Promise<readonly DesktopElement[]> {
		const caps = await this.detectCapabilities();
		if (!caps.display || !caps.xdotool)
			throw new DesktopControlError("engine_failed", "当前 Linux 会话没有可用的 X11 桌面操控能力");
		// Linux 侧没有跨应用可访问性元素树，返回空列表让规划器回退到屏幕截图 + 视觉规划。
		return [];
	}

	async screenSnapshot(_input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string> {
		const caps = await this.detectCapabilities();
		if (!caps.display || !caps.capture)
			throw new DesktopControlError("engine_failed", "当前 Linux 会话没有可用的屏幕截图工具");
		const directory = await mkdtemp(join(tmpdir(), "astravia-linux-screen-"));
		const file = join(directory, "screen.png");
		try {
			const candidate = caps.capture;
			const args =
				candidate === "gnome-screenshot"
					? ["-f", file]
					: candidate === "import"
						? ["-window", "root", file]
						: [file];
			await this.run(candidate, args, { signal, timeoutMs: COMMAND_TIMEOUT_MS });
			const data = await readFile(file);
			return `data:image/png;base64,${data.toString("base64")}`;
		} catch (error) {
			throw new DesktopControlError("engine_failed", "Linux 屏幕截图失败", { cause: error });
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}

	async act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		const caps = await this.ensureActionCapabilities(signal);
		showCursorOverlay(cursorMetaForAction(input.action));
		try {
			const action = input.action;
			const display = await this.displaySize(signal);
			switch (action.type) {
				case "click":
				case "double": {
					if (action.element !== undefined) invalid("Linux 桌面操控不支持按元素编号点击，请使用坐标点");
					if (!action.point) invalid("点击动作缺少 point");
					const point = this.toPixels(normalizePoint(action.point, "point"), display);
					await this.xdotool(["mousemove", "--sync", String(point.x), String(point.y)], signal);
					await this.xdotool(
						["click", ...(action.type === "double" ? ["--repeat", "2", "--delay", "80"] : []), "1"],
						signal,
					);
					break;
				}
				case "type": {
					if (action.element !== undefined) invalid("Linux 桌面操控不支持按元素编号输入");
					await this.xdotool(
						["type", "--clearmodifiers", "--delay", "12", "--", normalizeText(action.text)],
						signal,
					);
					break;
				}
				case "key":
					await this.xdotool(["key", "--clearmodifiers", normalizeKeyCombo(action.combo)], signal);
					break;
				case "scroll": {
					if (action.point) {
						const point = this.toPixels(normalizePoint(action.point, "point"), display);
						await this.xdotool(["mousemove", "--sync", String(point.x), String(point.y)], signal);
					}
					const dx = typeof action.dx === "number" && Number.isFinite(action.dx) ? action.dx : 0;
					const dy = typeof action.dy === "number" && Number.isFinite(action.dy) ? action.dy : 0;
					const vertical = this.scrollClicks(dy);
					const horizontal = this.scrollClicks(dx);
					if (vertical > 0)
						await this.xdotool(
							["click", "--repeat", String(vertical), "--delay", "20", dy > 0 ? "5" : "4"],
							signal,
						);
					if (horizontal > 0)
						await this.xdotool(
							["click", "--repeat", String(horizontal), "--delay", "20", dx > 0 ? "7" : "6"],
							signal,
						);
					break;
				}
				case "drag": {
					const from = this.toPixels(normalizePoint(action.from, "from"), display);
					const to = this.toPixels(normalizePoint(action.to, "to"), display);
					await this.xdotool(["mousemove", "--sync", String(from.x), String(from.y)], signal);
					await this.xdotool(["mousedown", "1"], signal);
					await this.xdotool(["mousemove", "--sync", String(to.x), String(to.y)], signal);
					await this.xdotool(["mouseup", "1"], signal);
					break;
				}
				case "wait":
					await wait(Math.max(0, Math.min(MAX_WAIT_MS, Math.round(action.milliseconds ?? 500))), signal);
					break;
				default:
					invalid(`不支持的桌面动作类型：${String((action as { type?: unknown }).type)}`);
			}
			void caps;
		} finally {
			scheduleCursorOverlayHide();
		}
	}

	async launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		const name = input.name.trim();
		if (!name) invalid("应用名称不能为空");
		try {
			await this.run("gtk-launch", [name], { signal, timeoutMs: 8_000 });
			return { launched: true };
		} catch {
			// Fall through to a PATH binary name.
		}
		try {
			const found = await this.run("which", [name], { signal, timeoutMs: 5_000 });
			const file = found.stdout.toString("utf8").trim().split(/\r?\n/)[0];
			if (file) {
				const launched = await this.launchDetached(file, []);
				return launched ? { launched: true } : { launched: false, message: `无法启动应用：${name}` };
			}
		} catch {
			// Report below.
		}
		return { launched: false, message: `未找到桌面应用：${name}` };
	}

	async closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		const name = input.name.trim();
		if (!name) return { closed: false, message: "应用名不能为空" };
		const ids = new Set<string>();
		for (const flag of ["--name", "--class"]) {
			try {
				const result = await this.run("xdotool", ["search", "--onlyvisible", flag, name], {
					signal,
					timeoutMs: 5_000,
				});
				for (const id of result.stdout.toString("utf8").trim().split(/\r?\n/)) {
					if (id.trim()) ids.add(id.trim());
				}
			} catch {
				// 换另一个匹配方式继续尝试。
			}
		}
		if (ids.size === 0) return { closed: false, message: `未找到可关闭的应用窗口：${name}` };
		let closed = 0;
		for (const id of ids) {
			try {
				await this.xdotool(["windowclose", id], signal);
				closed += 1;
			} catch {
				// 继续尝试其它匹配窗口。
			}
		}
		return closed > 0 ? { closed: true } : { closed: false, message: `无法关闭应用窗口：${name}` };
	}

	async permissionStatus(signal?: AbortSignal): Promise<DesktopPermissionStatus> {
		const caps = await this.detectCapabilities(signal);
		const supported = caps.display && caps.xdotool;
		return {
			supported,
			microphone: true,
			accessibility: supported,
			screenRecording: Boolean(caps.display && caps.capture),
		};
	}

	async permissionRequest(input: DesktopPermissionRequestInput): Promise<DesktopPermissionRequestResult> {
		if (input.permission === "microphone") return { granted: true };
		const status = await this.permissionStatus();
		if (!status.supported) {
			return {
				granted: false,
				message: "当前 Linux 会话缺少 X11 桌面操控工具（xdotool）或图形显示",
			};
		}
		return { granted: true };
	}

	private async ensureActionCapabilities(signal?: AbortSignal): Promise<void> {
		const caps = await this.detectCapabilities(signal);
		if (!caps.display || !caps.xdotool) {
			throw new DesktopControlError(
				"engine_failed",
				"当前 Linux 会话没有可用的 X11 桌面操控能力（需要 xdotool 与 DISPLAY）",
			);
		}
	}

	private async detectCapabilities(
		signal?: AbortSignal,
	): Promise<{ xdotool: boolean; capture: string | null; display: boolean }> {
		if (!this.capabilities) {
			this.capabilities = (async () => {
				const display = Boolean(this.env.DISPLAY || this.env.WAYLAND_DISPLAY);
				const xdotool = await this.hasTool("xdotool", signal);
				let capture: string | null = null;
				if (display) {
					for (const candidate of this.env.WAYLAND_DISPLAY
						? ["grim", "gnome-screenshot", "scrot", "import"]
						: ["gnome-screenshot", "scrot", "import", "grim"]) {
						if (await this.hasTool(candidate, signal)) {
							capture = candidate;
							break;
						}
					}
				}
				return { xdotool, capture, display };
			})();
		}
		return this.capabilities;
	}

	private async hasTool(name: string, signal?: AbortSignal): Promise<boolean> {
		try {
			await this.run("which", [name], { signal, timeoutMs: 5_000 });
			return true;
		} catch {
			return false;
		}
	}

	private async displaySize(signal?: AbortSignal): Promise<{ width: number; height: number }> {
		try {
			const result = await this.xdotool(["getdisplaygeometry"], signal);
			const [width, height] = result
				.trim()
				.split(/\s+/)
				.map((value) => Number(value));
			if (width && height && Number.isFinite(width) && Number.isFinite(height)) return { width, height };
		} catch {
			// Fall through to a safe default.
		}
		return { width: 1920, height: 1080 };
	}

	private toPixels(
		point: { x: number; y: number },
		display: { width: number; height: number },
	): { x: number; y: number } {
		return {
			x: Math.round((point.x / 1000) * (display.width - 1)),
			y: Math.round((point.y / 1000) * (display.height - 1)),
		};
	}

	private scrollClicks(delta: number): number {
		if (!Number.isFinite(delta) || delta === 0) return 0;
		return Math.max(1, Math.min(MAX_SCROLL_CLICKS, Math.round(Math.abs(delta) / 80)));
	}

	private async xdotool(args: readonly string[], signal?: AbortSignal): Promise<string> {
		try {
			const result = await this.run("xdotool", args, { signal, timeoutMs: COMMAND_TIMEOUT_MS });
			return result.stdout.toString("utf8");
		} catch (error) {
			throw new DesktopControlError("engine_failed", "xdotool 执行失败", { cause: error });
		}
	}
}
