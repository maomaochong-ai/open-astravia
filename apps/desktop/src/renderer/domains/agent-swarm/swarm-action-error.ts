import type { TFunction } from "i18next";

/** 把主进程蜂巢动作抛出的拒绝原因映射成本地化文案；无法识别的错误原样返回。 */
export function swarmActionErrorMessage(error: unknown, t: TFunction<"agent-swarm">): string {
	const raw = error instanceof Error ? error.message : String(error);
	if (/unknown[- ]member|unknown swarm worker:/i.test(raw)) return t("errors.unknownWorker");
	if (/retired[- ]member|has retired|worker is retired/i.test(raw)) return t("errors.retiredWorker");
	if (
		/swarm-not-running|cannot accept|not running|swarm is (paused|ending|completed|failed|cancelled)|resume it before/i.test(
			raw,
		)
	) {
		return t("errors.notRunning");
	}
	if (/swarm mode is disabled|swarm.*unavailable|swarm not available/i.test(raw)) return t("errors.unavailable");
	return raw;
}
