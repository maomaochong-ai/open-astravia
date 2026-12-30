import type { LocalAbilityPresentations } from "@preload/api";
import type { MarketAbility } from "@shared/lib/api";
import type { TFunction } from "i18next";
import type { AbilityItem } from "../types";
import {
	buildBundleAbilities,
	buildMcpAbilities,
	buildPluginAbilities,
	buildSkillAbilities,
	type LocalAbilityState,
} from "./build-ability-items";
import { decorateAbilityConflicts } from "./decorate-ability-conflicts";
import { withLocalAbilityPresentation } from "./local-ability-presentation";

export interface AssembleAbilityItemsInput {
	/** 已按界面语言归一的市场条目。 */
	readonly market: MarketAbility[];
	readonly local: LocalAbilityState;
	readonly presentations: LocalAbilityPresentations;
	readonly t: TFunction<"settings">;
	readonly trPlugin: Parameters<typeof buildPluginAbilities>[2];
}

/** 市场与本机安装态合成一份能力目录；能力页和插件查询共用，两边看到的条目一致。 */
export function assembleAbilityItems({
	market,
	local,
	presentations,
	t,
	trPlugin,
}: AssembleAbilityItemsInput): AbilityItem[] {
	const singles = [
		...buildSkillAbilities(market, local),
		...buildMcpAbilities(market, local, t),
		...buildPluginAbilities(market, local, trPlugin),
	].map((item) => withLocalAbilityPresentation(item, presentations));
	return decorateAbilityConflicts([...singles, ...buildBundleAbilities(market, singles, local, t)]);
}
