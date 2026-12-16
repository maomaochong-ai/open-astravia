import type { JSX, ReactNode } from "react";
import { Button } from "@astravia-org/ui";
import { SettingRow, SettingSection, type SettingSectionMeta } from "./SettingChrome";

export interface AboutSettingsLink {
	readonly id: string;
	/** 标题前的品牌图标，按 16px 绘制。 */
	readonly icon: ReactNode;
	readonly title: string;
	readonly description?: string;
	readonly actionLabel: string;
	/** 按钮尾图：外链（默认）或复制。 */
	readonly actionIcon?: "external" | "copy";
	readonly onOpen: () => void;
}

export interface AboutSettingsViewProps {
	/** 顶部居中的应用图标，由宿主渲染。 */
	readonly appIcon: ReactNode;
	readonly appName: string;
	/** 图标下方的版本号，如「版本 0.6.49」。 */
	readonly versionText: string;
	readonly labels: {
		readonly version: string;
		readonly community: string;
		readonly currentVersion: string;
	};
	readonly sections: {
		readonly version: SettingSectionMeta;
		readonly community: SettingSectionMeta;
	};
	readonly updatesDescription: string;
	/** 「版本介绍」与「检查更新」按钮，宿主注入（连着主进程的更新器）。 */
	readonly updatesAction: ReactNode;
	/** 下载 / 重启卡片；有更新时挂在版本行下面。 */
	readonly updatesDetail?: ReactNode;
	readonly links: readonly AboutSettingsLink[];
}

export function AboutSettingsView({
	appIcon,
	appName,
	versionText,
	labels,
	sections,
	updatesDescription,
	updatesAction,
	updatesDetail,
	links,
}: AboutSettingsViewProps): JSX.Element {
	return (
		<div className="mx-auto w-full max-w-[680px] px-8 pt-2 pb-4">
			<div className="flex flex-col items-center pt-4 pb-8 text-center">
				{appIcon}
				<h1 className="mt-4 text-[18px] font-semibold text-foreground">{appName}</h1>
				<p className="mt-1 text-[12px] text-muted-foreground tabular-nums">{versionText}</p>
			</div>

			<SettingSection title={labels.version} section={sections.version}>
				<SettingRow
					title={labels.currentVersion}
					description={updatesDescription || undefined}
					border={Boolean(updatesDetail)}
				>
					{updatesAction}
				</SettingRow>
				{updatesDetail ? <div className="px-5 pb-4">{updatesDetail}</div> : null}
			</SettingSection>

			<SettingSection title={labels.community} section={sections.community}>
				{links.map((link, index) => (
					<SettingRow
						key={link.id}
						title={link.title}
						description={link.description}
						icon={link.icon}
						border={index < links.length - 1}
					>
						<Button variant="field" onClick={link.onOpen}>
							{link.actionLabel}
							{link.actionIcon === "copy" ? (
								<span aria-hidden className="icon-[mdi--content-copy] h-3.5 w-3.5 text-muted-foreground" />
							) : (
								<span aria-hidden className="icon-[mdi--arrow-top-right] h-3.5 w-3.5 text-muted-foreground" />
							)}
						</Button>
					</SettingRow>
				))}
			</SettingSection>
		</div>
	);
}
