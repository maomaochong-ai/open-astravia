import { describe, expect, it } from "vitest";
import { addAllowedUser, generatePairingCode, isAllowlistEmpty } from "./access-pairing.js";
import { defaultImConfig } from "./config-store.js";

describe("access pairing helpers", () => {
	it("generates 8-char Crockford base32 codes that differ between calls", () => {
		const a = generatePairingCode();
		const b = generatePairingCode();
		expect(a).toHaveLength(8);
		expect(a).toMatch(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
		expect(a).not.toBe(b);
	});

	it("adds paired users to the right channel allowlist", () => {
		const base = defaultImConfig();
		expect(isAllowlistEmpty(base, "telegram")).toBe(true);

		const telegram = addAllowedUser(base, "telegram", "12345");
		expect(telegram.telegram.allowedUserIds).toEqual([12345]);
		expect(isAllowlistEmpty(telegram, "telegram")).toBe(false);

		const whatsapp = addAllowedUser(base, "whatsapp", "8613800138000@s.whatsapp.net");
		expect(whatsapp.whatsapp.allowedNumbers).toEqual(["8613800138000"]);

		const signal = addAllowedUser(base, "signal", "+8613900000000");
		expect(signal.signal.allowedNumbers).toEqual(["+8613900000000"]);

		const feishu = addAllowedUser(base, "feishu", "ou_1");
		expect(feishu.feishu.allowedUserIds).toEqual(["ou_1"]);
	});

	it("ignores non-numeric telegram ids and deduplicates", () => {
		const base = defaultImConfig();
		expect(addAllowedUser(base, "telegram", "not-a-number")).toBe(base);
		const once = addAllowedUser(base, "telegram", "42");
		expect(addAllowedUser(once, "telegram", "42")).toBe(once);
	});
});
