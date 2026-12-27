// @vitest-environment jsdom

import { renderHook, waitFor } from "@testing-library/react";
import { i18n, initI18n, loadLocaleBundle } from "@shared/i18n";
import type { RuntimeSandboxGrantInfo } from "@astravia/runtime-core";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { useSandboxGrantsBadgeModel } from "./useSandboxGrantsBadgeModel";

const GRANTS: RuntimeSandboxGrantInfo[] = [
	{
		id: "grant-network",
		sessionId: "runtime-a",
		toolName: "bash",
		capability: "network",
		grantRoot: "",
		firstTarget: "bun install",
		createdAt: 2,
	},
	{
		id: "grant-claude",
		sessionId: "runtime-a",
		toolName: "bash",
		capability: "unsandboxed",
		grantRoot: "claude",
		firstTarget: "claude -p hi",
		createdAt: 1,
	},
];

beforeAll(async () => {
	await loadLocaleBundle("en");
	initI18n();
	await i18n.changeLanguage("en");
});

beforeEach(() => {
	Object.assign(window, {
		astravia: {
			session: {
				listSandboxGrants: async () => GRANTS,
				revokeSandboxGrant: async () => {},
				revokeAllSandboxGrants: async () => {},
			},
		},
	});
});

describe("session sandbox grants badge", () => {
	it("lists command escalations by what they cover", async () => {
		const { result } = renderHook(() => useSandboxGrantsBadgeModel(["runtime-a"]));

		await waitFor(() => expect(result.current?.count).toBe(2));

		expect(result.current?.grants.map(({ capabilityLabel, grantRoot }) => ({ capabilityLabel, grantRoot }))).toEqual([
			{ capabilityLabel: "Network", grantRoot: "All commands in this session" },
			{ capabilityLabel: "Unsandboxed", grantRoot: "claude" },
		]);
	});
});
