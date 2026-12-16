/**
 * 主进程侧 SSE 事件流。
 *
 * 服务端 `/events/stream` 从 query 读取 access token，因此连接只能在主进程建立：
 * 渲染层通过 IPC 接收事件与连接状态，永远拿不到令牌，也拿不到带令牌的 URL。
 */
import { BrowserWindow, ipcMain } from "electron";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { getAppLogger } from "../logger.js";
import { broadcastUnauthorized, readUsableServerToken, tryRefreshAccessToken } from "./auth-session.js";

const log = getAppLogger("cloud-events");

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

export type CloudSseState = "disconnected" | "connecting" | "connected";

export interface ParsedSseEvent {
	event: string;
	data: string;
}

function currentToken(): string | undefined {
	return readUsableServerToken();
}

function broadcast(channel: string, payload?: unknown): void {
	for (const win of BrowserWindow.getAllWindows()) {
		if (win.isDestroyed()) continue;
		if (payload === undefined) win.webContents.send(channel);
		else win.webContents.send(channel, payload);
	}
}

let state: CloudSseState = "disconnected";

function setState(next: CloudSseState): void {
	state = next;
	broadcast("astravia:cloud:state", next);
}

/**
 * 解析 SSE 文本缓冲：返回完整事件帧与尚未收完的尾部。
 * 支持 `event:`、多行 `data:`、注释行、CRLF，以及空行分隔。
 */
export function parseSseBuffer(buffer: string): { events: ParsedSseEvent[]; rest: string } {
	const normalized = buffer.replace(/\r\n/g, "\n");
	const frames = normalized.split("\n\n");
	const rest = frames.pop() ?? "";
	const events: ParsedSseEvent[] = [];
	for (const frame of frames) {
		if (frame === "") continue;
		let event = "message";
		const dataLines: string[] = [];
		for (const line of frame.split("\n")) {
			if (line === "" || line.startsWith(":")) continue;
			const colon = line.indexOf(":");
			const field = colon === -1 ? line : line.slice(0, colon);
			let value = colon === -1 ? "" : line.slice(colon + 1);
			if (value.startsWith(" ")) value = value.slice(1);
			if (field === "event") event = value || "message";
			else if (field === "data") dataLines.push(value);
		}
		if (dataLines.length === 0) continue;
		events.push({ event, data: dataLines.join("\n") });
	}
	return { events, rest };
}

let running = false;
let retryCount = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let activeController: AbortController | null = null;

function clearRetryTimer(): void {
	if (retryTimer) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
}

function scheduleRetry(): void {
	if (!running || retryTimer) return;
	const base = Math.min(RECONNECT_BASE_MS * 2 ** retryCount, RECONNECT_MAX_MS);
	const delay = base * (0.8 + Math.random() * 0.4);
	retryCount++;
	retryTimer = setTimeout(() => {
		retryTimer = null;
		void connectLoop();
	}, delay);
	retryTimer.unref?.();
}

function emitFrame(event: string, rawData: string): void {
	if (event === "connected") {
		retryCount = 0;
		setState("connected");
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawData);
	} catch {
		return;
	}
	// 服务端普通事件帧是 {type, payload, timestamp}，只把 payload 交给业务处理器；
	// connected 握手帧没有 payload 包装，原样下发。
	const data =
		parsed !== null && typeof parsed === "object" && "payload" in parsed
			? (parsed as { payload: unknown }).payload
			: parsed;
	broadcast("astravia:cloud:event", { event, data });
}

async function connectLoop(): Promise<void> {
	if (!running) return;
	clearRetryTimer();
	activeController?.abort();
	const controller = new AbortController();
	activeController = controller;

	const token = currentToken();
	if (!token) {
		running = false;
		setState("disconnected");
		return;
	}
	setState("connecting");
	try {
		const url = `${DEFAULT_SERVER_URL.replace(/\/+$/, "")}/events/stream?token=${encodeURIComponent(token)}`;
		const response = await fetch(url, {
			signal: controller.signal,
			headers: { Accept: "text/event-stream" },
		});
		if (response.status === 401) {
			if (!running) return;
			const latest = currentToken();
			if (latest !== undefined && latest !== token) {
				// 别的请求已经轮换过 token，直接用新 token 重连。
				retryCount = 0;
				void connectLoop();
				return;
			}
			const outcome = await tryRefreshAccessToken();
			if (outcome.status === "unauthorized") {
				running = false;
				broadcastUnauthorized("事件流返回 401 且 refresh 失败");
				setState("disconnected");
				return;
			}
			setState("disconnected");
			scheduleRetry();
			return;
		}
		if (!response.ok || !response.body) {
			throw new Error(`HTTP ${response.status}`);
		}
		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		while (running) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const parsed = parseSseBuffer(buffer);
			buffer = parsed.rest;
			for (const frame of parsed.events) emitFrame(frame.event, frame.data);
		}
		if (!running) return;
		setState("disconnected");
		scheduleRetry();
	} catch (error) {
		if (!running || controller.signal.aborted) return;
		log.warn("事件流连接失败，稍后重试:", error);
		setState("disconnected");
		scheduleRetry();
	} finally {
		if (activeController === controller) activeController = null;
	}
}

/** 开始事件流；重复调用幂等。 */
export function startEventStream(): void {
	if (running) return;
	running = true;
	retryCount = 0;
	void connectLoop();
}

/** 停止事件流并断开上游连接。 */
export function stopEventStream(): void {
	running = false;
	clearRetryTimer();
	activeController?.abort();
	activeController = null;
	if (state !== "disconnected") setState("disconnected");
}

export function registerCloudEventIpc(): () => void {
	ipcMain.handle("astravia:cloud:events-start", () => {
		startEventStream();
	});
	ipcMain.handle("astravia:cloud:events-stop", () => {
		stopEventStream();
	});
	return () => {
		stopEventStream();
		ipcMain.removeHandler("astravia:cloud:events-start");
		ipcMain.removeHandler("astravia:cloud:events-stop");
	};
}
