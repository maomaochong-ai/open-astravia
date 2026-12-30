import { abilityUpdateCountAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useEffect } from "react";
import { listAbilityUpdates } from "../lib/ability-updates";
import { loadAbilityItems } from "../lib/load-ability-items";

/** 启动后先让首屏忙完；安装、同步会连着发好几次通知，合成一次检查。 */
const SETTLE_MS = 3_000;
/** 应用一直开着时，回到窗口才顺便再查，不设常驻定时器。 */
const RECHECK_AFTER_MS = 6 * 60 * 60 * 1_000;

async function countAbilityUpdates(): Promise<number> {
	// 没从市场装过东西就没有可更新的，不必为此去同步市场目录。
	if (Object.keys(await window.astravia.abilities.getLedger()).length === 0) return 0;
	return listAbilityUpdates(await loadAbilityItems()).length;
}

/** 能力页没打开时也知道有几个扩展可以更新。 */
export function useAbilityUpdateWatch(): void {
	const setCount = useSetAtom(abilityUpdateCountAtom);
	useEffect(() => {
		let timer: number | undefined;
		let generation = 0;
		let checkedAt = 0;
		const check = async (): Promise<void> => {
			const ticket = ++generation;
			checkedAt = Date.now();
			try {
				const count = await countAbilityUpdates();
				if (ticket === generation) setCount(count);
			} catch (error) {
				// 保留上一次的数量：读不出来不等于没有更新。
				console.warn("Ability update check failed", error);
			}
		};
		const schedule = (): void => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => void check(), SETTLE_MS);
		};
		const recheckOnFocus = (): void => {
			if (Date.now() - checkedAt > RECHECK_AFTER_MS) schedule();
		};
		schedule();
		const unsubscribes = [
			window.astravia.abilities.onOpenMarketplacesUpdated(schedule),
			window.astravia.plugins.onPluginsChanged((event) => {
				if (event?.reason !== "dev-status") schedule();
			}),
		];
		window.addEventListener("focus", recheckOnFocus);
		return () => {
			generation += 1;
			window.clearTimeout(timer);
			window.removeEventListener("focus", recheckOnFocus);
			for (const unsubscribe of unsubscribes) unsubscribe();
		};
	}, [setCount]);
}
