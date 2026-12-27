// @vitest-environment jsdom
/** 草稿里带蜂巢技能、而这个会话开不了蜂巢时不发送，草稿保留并提示原因；其他情况照常发送。 */
import { i18n, initI18n } from "@shared/i18n";
import type { InputSegment } from "@shared/lib/input-tokens";
import { currentScenarioAtom, inputSegmentsAtom } from "@shared/store/atoms";
import { toastsAtom } from "@shared/store/toast-atoms";
import { renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSwarmSkillSendGate } from "./useSwarmAvailability";

initI18n();

const store = getDefaultStore();

function installIpc(options: { enabled?: boolean; sessionAllowed?: boolean }): void {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: {
			runtimeConfiguration: {
				list: vi.fn(async () => ({
					entries: [{ configurationId: "astravia.swarm", value: { enabled: options.enabled ?? true } }],
				})),
			},
			agentSwarm: {
				available: vi.fn(async () => options.sessionAllowed ?? true),
			},
			skills: {
				list: vi.fn(async () => [
					{ name: "review", description: "", type: "skill", source: "user" },
					{ name: "relay", alias: "接力", description: "", type: "skill", source: "user", swarmColor: 1 },
				]),
			},
		},
	});
}

async function send(segments: InputSegment[]): Promise<boolean> {
	store.set(inputSegmentsAtom, segments);
	const { result } = renderHook(() => useSwarmSkillSendGate("session-1", "/workspace"));
	return result.current();
}

beforeEach(() => {
	store.set(toastsAtom, []);
	store.set(currentScenarioAtom, "conversation");
});

describe("蜂巢技能发送拦截", () => {
	it("会话创建时没有启用蜂巢则拦下带蜂巢技能的草稿并说明原因", async () => {
		installIpc({ enabled: true, sessionAllowed: false });

		expect(await send([{ kind: "skill", name: "relay" }, { kind: "text", text: " 查一下" }])).toBe(true);
		expect(store.get(toastsAtom).map(({ title, message }) => ({ title, message }))).toEqual([
			{
				title: i18n.t("chat:slashPanel.swarm.blockedTitle", { name: "接力" }),
				message: i18n.t("chat:newSession.swarmSelector.unavailable.session"),
			},
		]);
		expect(store.get(inputSegmentsAtom)).toHaveLength(2);
	});

	it("设置里关闭蜂巢模式时同样拦下", async () => {
		installIpc({ enabled: false, sessionAllowed: true });
		expect(await send([{ kind: "skill", name: "relay" }])).toBe(true);
		expect(store.get(toastsAtom)[0]?.message).toBe(
			i18n.t("chat:newSession.swarmSelector.unavailable.switchedOff"),
		);
	});

	it("普通技能、能开蜂巢的会话都照常发送", async () => {
		installIpc({ enabled: true, sessionAllowed: false });
		expect(await send([{ kind: "skill", name: "review" }])).toBe(false);

		installIpc({ enabled: true, sessionAllowed: true });
		expect(await send([{ kind: "skill", name: "relay" }])).toBe(false);
		expect(store.get(toastsAtom)).toEqual([]);
	});
});
