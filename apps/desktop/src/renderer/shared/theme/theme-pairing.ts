import { atom, type Getter, type Setter } from "jotai";
import { chatBackgroundAtom, heroOrnamentAtom, newSessionTextureAtom } from "../store/ui-atoms";
import { type ChatBackgroundId, setStoredChatBackgroundId } from "./chat-background";
import { type NewSessionTextureId, setStoredNewSessionTextureId } from "./new-session-texture";
import { type OrnamentId, setStoredOrnamentId } from "./ornament";
import type { PluginDecorId } from "./plugin-decor";
import type { ThemePairing } from "./tokens";

/**
 * 主题搭配：选中一款主题时，把它声明的背景与装饰件一起换上。
 *
 * 搭配直接写进各项自己的选择里，所以用户随时可以单独改；这里只额外记下「换上了什么、
 * 换之前用户选的是什么」。离开主题时，仍是搭配原样的项换回用户自己的选择，改过的保持不动。
 */
export const THEME_PAIRING_STORAGE_KEY = "astravia-theme-pairing";

type Slot = keyof ThemePairing;
type PairingRecords = Partial<Record<Slot, { readonly applied: string; readonly previous: string }>>;

interface SlotAccess {
	read(get: Getter): string;
	write(set: Setter, id: string): void;
}

// 写回的只会是读出来的旧值或主题声明的 id，所以这里按各自的 id 类型收窄是安全的。
const SLOTS: Record<Slot, SlotAccess> = {
	newSession: {
		read: (get) => get(newSessionTextureAtom),
		write: (set, id) => {
			setStoredNewSessionTextureId(id as NewSessionTextureId | PluginDecorId);
			set(newSessionTextureAtom, id as NewSessionTextureId | PluginDecorId);
		},
	},
	chat: {
		read: (get) => get(chatBackgroundAtom),
		write: (set, id) => {
			setStoredChatBackgroundId(id as ChatBackgroundId | PluginDecorId);
			set(chatBackgroundAtom, id as ChatBackgroundId | PluginDecorId);
		},
	},
	ornament: {
		read: (get) => get(heroOrnamentAtom),
		write: (set, id) => {
			setStoredOrnamentId(id as OrnamentId | PluginDecorId);
			set(heroOrnamentAtom, id as OrnamentId | PluginDecorId);
		},
	},
};

const SLOT_NAMES = Object.keys(SLOTS) as Slot[];

function readRecords(): PairingRecords {
	try {
		return (JSON.parse(localStorage.getItem(THEME_PAIRING_STORAGE_KEY) ?? "{}") as PairingRecords | null) ?? {};
	} catch {
		return {};
	}
}

function writeRecords(records: PairingRecords): void {
	if (Object.keys(records).length === 0) localStorage.removeItem(THEME_PAIRING_STORAGE_KEY);
	else localStorage.setItem(THEME_PAIRING_STORAGE_KEY, JSON.stringify(records));
}

/** 换了主题：换上新主题的搭配；新主题没管的项，若还是上一款主题配的就换回用户自己的选择。 */
export const followThemePairingAtom = atom(null, (get, set, pairing: ThemePairing | undefined) => {
	const records = readRecords();
	const next: PairingRecords = {};
	for (const slot of SLOT_NAMES) {
		const current = SLOTS[slot].read(get);
		const record = records[slot];
		const own = record?.applied === current ? record.previous : current;
		const applied = pairing?.[slot];
		if (applied) next[slot] = { applied, previous: own };
		const target = applied ?? own;
		if (target !== current) SLOTS[slot].write(set, target);
	}
	writeRecords(next);
});

/** 恢复当前主题的默认搭配。选这款主题之前的选择照旧留着，离开主题时仍换回它，而不是换回中途试过的。 */
export const restoreThemePairingAtom = atom(null, (get, set, pairing: ThemePairing) => {
	const records = readRecords();
	const next: PairingRecords = {};
	for (const slot of SLOT_NAMES) {
		const applied = pairing[slot];
		if (!applied) continue;
		const current = SLOTS[slot].read(get);
		next[slot] = { applied, previous: records[slot]?.previous ?? current };
		if (applied !== current) SLOTS[slot].write(set, applied);
	}
	writeRecords(next);
});

/** 各项当前的选择，形状与主题搭配一致，供界面判断有没有偏离搭配。 */
const currentDecorAtom = atom((get) => ({
	newSession: SLOTS.newSession.read(get),
	chat: SLOTS.chat.read(get),
	ornament: SLOTS.ornament.read(get),
}));

export const isThemePairingIntactAtom = atom((get) => {
	const current = get(currentDecorAtom);
	return (pairing: ThemePairing): boolean =>
		SLOT_NAMES.every((slot) => pairing[slot] === undefined || pairing[slot] === current[slot]);
});
