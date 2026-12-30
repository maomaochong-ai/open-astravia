import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { SwarmViewModel } from "@astravia-org/theme-ui/swarm";
import { shareStructure } from "@shared/lib/share-structure";
import { useEffect, useMemo, useRef } from "react";
import { swarmViewModelFromDocument } from "./swarm-view-model-mapping";

/**
 * 把蜂巢会话文档映射成视图模型，并沿用上一次里没变的部分：主进程每次推送整份文档，
 * 大多数推送只改动一个工蜂，沿用后各处 memo 只需要看真正变化的部分。
 */
export function useSwarmViewModel(session: SwarmSessionDocument | null | undefined): SwarmViewModel | null {
	const previous = useRef<SwarmViewModel | null>(null);
	const model = useMemo(
		() => (session ? shareStructure(previous.current ?? undefined, swarmViewModelFromDocument(session)) : null),
		[session],
	);
	useEffect(() => {
		previous.current = model;
	}, [model]);
	return model;
}

/** The newest value while `live`; the last one seen live otherwise, so hidden views have nothing to redraw. */
export function useWhileLive<Value>(value: Value, live: boolean): Value {
	const kept = useRef(value);
	useEffect(() => {
		if (live) kept.current = value;
	}, [live, value]);
	return live ? value : kept.current;
}
