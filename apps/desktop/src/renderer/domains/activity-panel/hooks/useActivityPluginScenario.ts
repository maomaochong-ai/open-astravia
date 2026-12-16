import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import { currentScenarioAtom, pendingSessionCreationAtom, pendingSessionOpenAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";

/**
 * 活动面板本帧用的插件场景。
 *
 * 打开已有会话时 `useSessionOpener` 会先清空 `currentScenario`（fail-closed：旧会话的场景
 * 不能冒充新会话），等 `session.getState` 回来才提交新值。这段窗口里把 null 直接交给面板
 * 的代价很具体：`useActivityTabDefinitions` 只剩内置页签，插件页签从标签栏消失、内容组件
 * 被卸载，等场景回填后又整份重挂——文件树、Git 面板、面板内的选中状态全部从头加载。
 *
 * 所以只在「会话切换正在进行」时沿用上一次已知场景；切换结束或失败回落之后照旧跟随
 * `currentScenario`，不做长期记忆。
 */
export function useActivityPluginScenario(): ConversationScenario | undefined {
	const scenario = useAtomValue(currentScenarioAtom) ?? undefined;
	// 两个原子都要订阅：写成 `a !== null || useAtomValue(b) !== null` 会在第一个原子非空时
	// 跳过第二个 hook 调用，React 会立刻报「Rendered fewer hooks than expected」。
	const openingSession = useAtomValue(pendingSessionOpenAtom) !== null;
	const creatingSession = useAtomValue(pendingSessionCreationAtom) !== null;
	const switching = openingSession || creatingSession;
	const [lastScenario, setLastScenario] = useState(scenario);
	useEffect(() => {
		if (scenario !== undefined) setLastScenario(scenario);
	}, [scenario]);
	return switching ? (scenario ?? lastScenario) : scenario;
}
