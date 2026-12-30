import { useAbilityUpdateWatch } from "../hooks/useAbilityUpdateWatch";

/** 只负责在后台数可更新的扩展，自己不画任何东西；独立成组件，数量变化不会带着别处重渲染。 */
export function AbilityUpdateWatcher(): null {
	useAbilityUpdateWatch();
	return null;
}
