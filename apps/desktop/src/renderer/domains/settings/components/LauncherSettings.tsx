import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import { formatShortcut } from "@shared/lib/platform";
import { getEffectiveShortcut, loadShortcutBindings } from "@shared/lib/shortcuts";
import { commandMenuOpenAtom } from "@shared/store/atoms";

/**
 * 设置 → 启动器。
 *
 * 命令面板没有常驻入口，没用过的人不会下意识去按，所以这一页要让人「看见」它：
 * 上面是当前唤起键与「立即打开」，下面是它能做什么。改键统一在「快捷键」页，
 * 这里只给出入口，避免同一个动作在两处配置。
 */
const FEATURES = [
	{ icon: "icon-[solar--magnifer-linear]", key: "search" },
	{ icon: "icon-[solar--add-circle-linear]", key: "newSession" },
	{ icon: "icon-[solar--folder-with-files-linear]", key: "project" },
	{ icon: "icon-[solar--bolt-linear]", key: "action" },
] as const;

export function LauncherSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const setCommandMenuOpen = useSetAtom(commandMenuOpenAtom);
	const open = useAtomValue(commandMenuOpenAtom);
	const [shortcut, setShortcut] = useState("");

	// 改键发生在别处，这里每次挂载重新读一次，避免显示上一次的旧值。
	useEffect(() => {
		void loadShortcutBindings().then((bindings) => {
			setShortcut(getEffectiveShortcut("open-command-menu", bindings));
		});
	}, []);

	return (
		<section className="grid gap-6" aria-labelledby="settings-launcher">
			<header className="grid gap-1">
				<h2 id="settings-launcher" className="text-[15px] font-medium text-foreground">
					{t("launcher.title")}
				</h2>
				<p className="text-[12px] leading-relaxed text-muted-foreground">{t("launcher.subtitle")}</p>
			</header>

			<div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/60 px-4 py-3">
				<span className="text-[12px] text-muted-foreground">{t("launcher.pressBefore")}</span>
				<kbd className="rounded-md border border-border/70 bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">
					{shortcut ? formatShortcut(shortcut) : t("launcher.shortcutUnknown")}
				</kbd>
				<span className="text-[12px] text-muted-foreground">{t("launcher.pressAfter")}</span>
				<Button variant="secondary" size="sm" className="ml-auto" onClick={() => setCommandMenuOpen(!open)}>
					{t("launcher.tryNow")}
				</Button>
			</div>

			<div className="grid gap-2">
				<span className="text-[12px] font-medium text-muted-foreground">{t("launcher.featuresTitle")}</span>
				<ul className="grid gap-2 sm:grid-cols-2">
					{FEATURES.map(({ icon, key }) => (
						<li key={key} className="flex items-start gap-2.5 rounded-xl border border-border/60 px-3 py-2.5">
							<span aria-hidden="true" className={`${icon} mt-0.5 size-4 shrink-0 text-muted-foreground`} />
							<div className="grid gap-0.5">
								<span className="text-[13px] font-medium text-foreground">
									{t(`launcher.features.${key}.title`)}
								</span>
								<span className="text-[12px] leading-relaxed text-muted-foreground">
									{t(`launcher.features.${key}.description`)}
								</span>
							</div>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}
