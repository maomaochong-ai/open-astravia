import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import { type ImTransportSelector, isImTransportSelector } from "./channels.js";
import type { DeliveryChatEvent, SessionStateEntry } from "./host-protocol.js";

/**
 * Persistent IM routing table. Mirror of the in-memory MemoryStore inside
 * the sidecar. The sidecar streams state_patch events on every change; we
 * apply them here and atomically rewrite the file. On sidecar (re)start we
 * read this file and replay the snapshot via the init frame.
 *
 * Path: ~/.astravia/desktop-app/im-state.json
 *
 * Schema v3: keyed by (userId, chatId). v3 supersedes v2 in everything but
 * version numbersplit im-gateway's cwd from the desktop "对话"
 * cwd, which makes every v2 entry's `sessionPath` (pointing into the old
 * shared cwd) a dead reference. Pre-v3 files are dropped on load so each
 * chat starts a brand-new session in the new IM cwd on its next message.
 */
export interface ImStateFile {
	version: 3;
	sessions: SessionStateEntry[];
	/**
	 * 各渠道的自动化结果接收对话。字段可选，所以在此字段出现前写入的 v3
	 * 文件仍能正常加载；按渠道分组，因为对话 ID 只在签发它的平台上有意义。
	 */
	deliveryChats?: Partial<Record<ImTransportSelector, AutomationDeliveryChat>>;
}

export interface AutomationDeliveryChat {
	chatId: string;
	userId: string;
	/** 由 /notify 指定，而非取自首个私聊。 */
	explicit: boolean;
	/** 目标写入时间（ISO）。 */
	setAt: string;
}

const STATE_VERSION = 3;
const DEFAULT_PATH = join(getAstraviaHomePath(), "desktop-app", "im-state.json");

export function defaultImStatePath(): string {
	return DEFAULT_PATH;
}

export function loadImState(filePath = DEFAULT_PATH): ImStateFile {
	if (!existsSync(filePath)) {
		return { version: STATE_VERSION, sessions: [] };
	}
	try {
		const raw = readFileSync(filePath, "utf-8");
		const parsed = JSON.parse(raw) as { version?: number; sessions?: unknown; deliveryChats?: unknown };
		if (parsed.version !== STATE_VERSION) {
			// v1 用 projectId，v2 用旧的共享 cwd 路径。两者都
			// 不能向 v3 迁移——sessionPath 已经是死引用，直接重置让每个 chat 重起。
			return { version: STATE_VERSION, sessions: [] };
		}
		return {
			version: STATE_VERSION,
			sessions: Array.isArray(parsed.sessions) ? (parsed.sessions as SessionStateEntry[]) : [],
			deliveryChats: parseDeliveryChats(parsed.deliveryChats),
		};
	} catch {
		return { version: STATE_VERSION, sessions: [] };
	}
}

export function saveImState(state: ImStateFile, filePath = DEFAULT_PATH): void {
	atomicWriteJSON(filePath, state);
}

/**
 * Apply a single state_patch and return the new state. Empty sessionPath
 * means "delete this entry"; otherwise upsert.
 */
export function applyStatePatch(state: ImStateFile, patch: SessionStateEntry): ImStateFile {
	const sessions = state.sessions.filter((s) => !(s.userId === patch.userId && s.chatId === patch.chatId));
	if (patch.sessionPath) {
		sessions.push(patch);
	}
	return { ...state, version: STATE_VERSION, sessions };
}

/**
 * 应用一个 delivery_chat 提议。显式提议（/notify）总是覆盖目标；隐式提议
 * （一条私聊消息）只在空位时填充，因此之后别人再发消息也不会挪走它。
 * 无需改动时返回同一对象。
 */
export function applyDeliveryChat(
	state: ImStateFile,
	transport: ImTransportSelector,
	proposal: Pick<DeliveryChatEvent, "chatId" | "userId" | "explicit">,
	now: Date = new Date(),
): ImStateFile {
	if (!proposal.chatId) return state;
	const current = state.deliveryChats?.[transport];
	if (current && !proposal.explicit) return state;
	if (current && current.chatId === proposal.chatId && current.explicit === proposal.explicit) return state;
	const next: AutomationDeliveryChat = {
		chatId: proposal.chatId,
		userId: proposal.userId,
		explicit: proposal.explicit,
		setAt: now.toISOString(),
	};
	return { ...state, deliveryChats: { ...state.deliveryChats, [transport]: next } };
}

/** 忘掉该渠道的接收对话；下一条私聊消息会重新填上。 */
export function clearDeliveryChat(state: ImStateFile, transport: ImTransportSelector): ImStateFile {
	if (!state.deliveryChats?.[transport]) return state;
	const { [transport]: _cleared, ...rest } = state.deliveryChats;
	return { ...state, deliveryChats: rest };
}

function parseDeliveryChats(value: unknown): ImStateFile["deliveryChats"] {
	if (!value || typeof value !== "object") return undefined;
	const out: Partial<Record<ImTransportSelector, AutomationDeliveryChat>> = {};
	for (const [transport, entry] of Object.entries(value as Record<string, unknown>)) {
		if (!isImTransportSelector(transport) || !entry || typeof entry !== "object") continue;
		const chat = entry as Partial<AutomationDeliveryChat>;
		if (typeof chat.chatId !== "string" || chat.chatId === "") continue;
		out[transport] = {
			chatId: chat.chatId,
			userId: typeof chat.userId === "string" ? chat.userId : "",
			explicit: chat.explicit === true,
			setAt: typeof chat.setAt === "string" ? chat.setAt : "",
		};
	}
	return Object.keys(out).length > 0 ? out : undefined;
}
