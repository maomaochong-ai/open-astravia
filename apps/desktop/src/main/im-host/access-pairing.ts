import { randomInt } from "node:crypto";
import type { ImConfig, ImTransportSelector } from "./config-store.js";

/** Crockford base32 alphabet (no I, L, O, U) — easy to type on a phone. */
const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_TTL_SECONDS = 600;

export function generatePairingCode(): string {
	let code = "";
	for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
		code += CROCKFORD_BASE32[randomInt(CROCKFORD_BASE32.length)];
	}
	return code;
}

function normalizeWhatsappId(raw: string): string {
	const beforeAt = raw.split("@")[0] ?? raw;
	const beforeColon = beforeAt.split(":")[0] ?? beforeAt;
	return beforeColon.replace(/[^0-9]/g, "");
}

/** Append the paired sender to the channel allowlist (deduplicated). */
export function addAllowedUser(config: ImConfig, transport: ImTransportSelector, userId: string): ImConfig {
	const trimmed = userId.trim();
	if (!trimmed) return config;

	switch (transport) {
		case "telegram": {
			const numeric = Number(trimmed);
			if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) return config;
			const current = config.telegram.allowedUserIds ?? [];
			if (current.includes(numeric)) return config;
			return { ...config, telegram: { ...config.telegram, allowedUserIds: [...current, numeric] } };
		}
		case "slack": {
			const current = config.slack.allowedUserIds ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, slack: { ...config.slack, allowedUserIds: [...current, trimmed] } };
		}
		case "discord": {
			const current = config.discord.allowedUserIds ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, discord: { ...config.discord, allowedUserIds: [...current, trimmed] } };
		}
		case "signal": {
			const current = config.signal.allowedNumbers ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, signal: { ...config.signal, allowedNumbers: [...current, trimmed] } };
		}
		case "whatsapp": {
			const value = normalizeWhatsappId(trimmed);
			if (!value) return config;
			const current = config.whatsapp.allowedNumbers ?? [];
			if (current.includes(value)) return config;
			return { ...config, whatsapp: { ...config.whatsapp, allowedNumbers: [...current, value] } };
		}
		case "imessage": {
			const current = config.imessage.allowedHandles ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, imessage: { ...config.imessage, allowedHandles: [...current, trimmed] } };
		}
		case "feishu": {
			const current = config.feishu.allowedUserIds ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, feishu: { ...config.feishu, allowedUserIds: [...current, trimmed] } };
		}
		case "wechat": {
			const current = config.wechat.allowedUserIds ?? [];
			if (current.includes(trimmed)) return config;
			return { ...config, wechat: { ...config.wechat, allowedUserIds: [...current, trimmed] } };
		}
	}
}

export function isAllowlistEmpty(config: ImConfig, transport: ImTransportSelector): boolean {
	switch (transport) {
		case "telegram":
			return (config.telegram.allowedUserIds?.length ?? 0) === 0;
		case "slack":
			return (config.slack.allowedUserIds?.length ?? 0) === 0;
		case "discord":
			return (config.discord.allowedUserIds?.length ?? 0) === 0;
		case "signal":
			return (config.signal.allowedNumbers?.length ?? 0) === 0;
		case "whatsapp":
			return (config.whatsapp.allowedNumbers?.length ?? 0) === 0;
		case "imessage":
			return (config.imessage.allowedHandles?.length ?? 0) === 0;
		case "feishu":
			return (config.feishu.allowedUserIds?.length ?? 0) === 0;
		case "wechat":
			return (config.wechat.allowedUserIds?.length ?? 0) === 0;
	}
}
