/**
 * `section` 与 `$tab` 对不上时该怎么办。
 *
 * `search.section` 与 `$tab` 是两段独立地址：手动改地址、旧深链、或上一个页面留下的
 * `?section=` 都可能让它们对不上。把用户从当前 tab 拽走会表现为「点了别处，却被带到
 * 设置页的另一个页面」，所以只有带导航序号（真正点了深链）才换 tab；否则把不属于
 * 本 tab 的 section 清掉，停在用户所在的页。
 *
 * 单独放一个文件而不是留在 hook 里：判定是纯逻辑，值得被直接测到。
 */
export type SettingsTabReconcile =
	| { readonly kind: "none" }
	| { readonly kind: "follow-section"; readonly tab: string; readonly section: string }
	| { readonly kind: "drop-section"; readonly tab: string };

export function reconcileSettingsTab(input: {
	readonly activeTab: string;
	readonly targetSection: { readonly id: string; readonly tab: string } | undefined;
	readonly validTabKeys: ReadonlySet<string>;
	readonly navigationNonce: string | undefined;
}): SettingsTabReconcile {
	const { activeTab, targetSection, validTabKeys, navigationNonce } = input;
	if (!targetSection || targetSection.tab === activeTab) return { kind: "none" };
	if (!validTabKeys.has(targetSection.tab)) return { kind: "none" };
	if (targetSection.tab === "mcp") return { kind: "none" };
	if (navigationNonce !== undefined) {
		return { kind: "follow-section", tab: targetSection.tab, section: targetSection.id };
	}
	return { kind: "drop-section", tab: activeTab };
}
