import { currentScenarioAtom, inputSegmentsAtom } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useAtomValue, useStore } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * 当前输入区不能起蜂巢的原因，能起时为 null。
 * - scenario：不是桌面会话 / 项目会话；
 * - switched-off：设置页把蜂巢模式关了；
 * - session：这个会话创建时选了「不用蜂巢」（设置开关只影响之后新建的会话）。
 */
export type SwarmUnavailableReason = "scenario" | "switched-off" | "session";

export const SWARM_UNAVAILABLE_REASON_KEYS = {
	scenario: "newSession.swarmSelector.unavailable.scenario",
	"switched-off": "newSession.swarmSelector.unavailable.switchedOff",
	session: "newSession.swarmSelector.unavailable.session",
} as const;

function isDesktopScenario(scenario: string | null): boolean {
	return scenario === null || scenario === "conversation" || scenario === "project";
}

async function readSwarmEnabled(): Promise<boolean> {
	try {
		const catalog = await window.astravia.runtimeConfiguration.list();
		const entry = catalog.entries.find((candidate) => candidate.configurationId === "astravia.swarm");
		const value = entry?.value;
		if (
			typeof value === "object" &&
			value !== null &&
			typeof (value as { enabled?: unknown }).enabled === "boolean"
		) {
			return (value as { enabled: boolean }).enabled;
		}
	} catch {
		// 读不到时按开启处理，发送路径由主进程再校验。
	}
	return true;
}

async function readSessionAllowed(runtimeId: string): Promise<boolean> {
	try {
		const available = window.astravia.agentSwarm?.available;
		if (typeof available !== "function") return true;
		return await available(runtimeId);
	} catch {
		// 读不到时按可用处理，发送路径由主进程再校验。
		return true;
	}
}

/** 与主进程同口径：会话能否开蜂巢由创建时固化的选择决定，尚未创建的会话跟随设置开关。 */
async function readUnavailableReason(
	scenario: string | null,
	runtimeId: string | undefined,
): Promise<SwarmUnavailableReason | null> {
	if (!isDesktopScenario(scenario)) return "scenario";
	const [enabled, sessionAllowed] = await Promise.all([
		readSwarmEnabled(),
		runtimeId ? readSessionAllowed(runtimeId) : Promise.resolve(true),
	]);
	if (!enabled) return "switched-off";
	if (!sessionAllowed) return "session";
	return null;
}

/**
 * 每次展开面板时重读；未读到前按可用处理。
 * `runtimeId` 是当前会话的运行时 id：新建会话页还没建会话时传 undefined。
 */
export function useSwarmAvailability(runtimeId: string | undefined, open: boolean): SwarmUnavailableReason | null {
	const scenario = useAtomValue(currentScenarioAtom);
	const [state, setState] = useState<SwarmUnavailableReason | null>(null);

	useEffect(() => {
		if (!open) return;
		if (!isDesktopScenario(scenario)) return;
		let alive = true;
		void readUnavailableReason(scenario, runtimeId).then(
			(reason) => {
				if (alive) setState(reason);
			},
			() => undefined,
		);
		return () => {
			alive = false;
		};
	}, [open, runtimeId, scenario]);

	if (!isDesktopScenario(scenario)) return "scenario";
	return state;
}

/**
 * 草稿里引用了蜂巢技能、而当前会话开不了蜂巢时不发送：蜂后拿不到蜂巢工具，技能内容只会被当成普通对话。
 * 草稿保持不动，弹出提示说明原因；返回 true 表示已拦下这次发送。
 */
export function useSwarmSkillSendGate(runtimeId: string | undefined, cwd: string | undefined): () => Promise<boolean> {
	const { t } = useTranslation("chat");
	const store = useStore();
	return useCallback(async () => {
		const names = new Set(
			store.get(inputSegmentsAtom).flatMap((segment) => (segment.kind === "skill" ? [segment.name] : [])),
		);
		if (names.size === 0) return false;
		const reason = await readUnavailableReason(store.get(currentScenarioAtom), runtimeId).catch(() => null);
		if (!reason) return false;
		const skills = await window.astravia.skills.list(cwd).catch(() => []);
		const swarmSkill = skills.find((skill) => skill.swarmColor !== undefined && names.has(skill.name));
		if (!swarmSkill) return false;
		showToast({
			variant: "info",
			title: t("slashPanel.swarm.blockedTitle", { name: swarmSkill.alias || swarmSkill.name }),
			message: t(SWARM_UNAVAILABLE_REASON_KEYS[reason]),
		});
		return true;
	}, [cwd, runtimeId, store, t]);
}
