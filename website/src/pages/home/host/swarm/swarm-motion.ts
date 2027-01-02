import { type DependencyList, type RefObject, useLayoutEffect } from "react";

/**
 * 复用宿主 swarm-motion 的相位锁定逻辑（官网本地实现，不依赖宿主包）：
 * 所有蜂群动画按 110ms 拍点对齐到文档时间线原点，避免多只蜜蜂各自起跳造成掉帧。
 */
export const SWARM_MOTION_TICK_MS = 110;

export function lockMotionPhase(root: Element | null): void {
	if (!root || typeof root.getAnimations !== "function") return;
	for (const animation of root.getAnimations({ subtree: true })) {
		if (animation.playState === "running" && animation.startTime !== 0) animation.startTime = 0;
	}
}

const pendingRoots = new Set<Element>();
let lockScheduled = false;

function scheduleMotionPhaseLock(root: Element | null): void {
	if (!root) return;
	pendingRoots.add(root);
	if (lockScheduled) return;
	lockScheduled = true;
	const run = () => {
		lockScheduled = false;
		const roots = [...pendingRoots].filter((candidate) => candidate.isConnected);
		pendingRoots.clear();
		for (const candidate of roots) {
			if (!roots.some((other) => other !== candidate && other.contains(candidate))) lockMotionPhase(candidate);
		}
	};
	if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
	else setTimeout(run, 0);
}

export function useMotionPhaseLock(ref: RefObject<Element | null>, deps: DependencyList): void {
	useLayoutEffect(() => scheduleMotionPhaseLock(ref.current), deps);
}
