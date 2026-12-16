import { ASTRAVIA_GITHUB_URL, ASTRAVIA_ISSUES_URL, openAstraviaGithub } from "@shared/github";
import { useAppIcon } from "@shared/hooks/useAppIcon";
import { useUpdateCheckerModel } from "@shared/hooks/useUpdateCheckerModel";
import { showToast } from "@shared/store/toast-atoms";
import { shouldShowUpdateDetail, UpdateCheckerAction, UpdateCheckerDetail } from "@astravia-org/theme-ui/overlays";
import { type AboutSettingsLink, AboutSettingsView } from "@astravia-org/theme-ui/settings";
import { useTranslation } from "react-i18next";
import { useAppIconPreview } from "../useAppIconPreview";
import { SETTINGS_SECTION } from "../registry";
import { useSettingsPageHeader } from "./useSettingsPageHeader";
import { SquircleIcon } from "./SquircleIcon";

const WEBSITE_URL = "https://www.astravia.dev";
const TWITTER_URL = "https://x.com/perfectyork";
const EMAIL_ADDRESS = "perfectyork@163.com";
const QQ_CHANNEL_ID = "pd44314803";

function openExternal(url: string): () => void {
	return () => void window.astravia.shell.openExternal(url);
}

export function AboutSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const updates = useUpdateCheckerModel();
	// 顶部图标跟设置 → 外观里选的应用图标一致；换图标时主进程广播，这里跟着换。
	const { iconId: appIconId } = useAppIcon();
	const appIconPreview = useAppIconPreview(appIconId);
	useSettingsPageHeader({ title: t("tabAbout") });

	const links: AboutSettingsLink[] = [
		{
			id: "website",
			icon: <span aria-hidden className="icon-[mdi--web] size-4" />,
			title: t("aboutWebsite"),
			description: t("aboutWebsiteDescription"),
			actionLabel: t("aboutWebsiteAction"),
			onOpen: openExternal(WEBSITE_URL),
		},
		{
			id: "github",
			icon: <span aria-hidden className="icon-[mdi--github] size-4" />,
			title: t("aboutGithub"),
			description: t("aboutGithubDescription"),
			actionLabel: t("aboutGithubAction"),
			onOpen: openAstraviaGithub,
		},
		{
			id: "twitter",
			icon: <span aria-hidden className="icon-[tabler--brand-x] size-4" />,
			title: t("aboutTwitter"),
			description: t("aboutTwitterDescription"),
			actionLabel: t("aboutTwitterAction"),
			onOpen: openExternal(TWITTER_URL),
		},
		{
			id: "qq",
			icon: <span aria-hidden className="icon-[mdi--qqchat] size-4" />,
			title: t("aboutQq"),
			description: t("aboutQqDescription"),
			actionLabel: t("aboutQqAction"),
			actionIcon: "copy",
			onOpen: () => {
				void navigator.clipboard
					.writeText(QQ_CHANNEL_ID)
					.then(() => showToast({ variant: "success", message: t("aboutQqCopied") }))
					.catch(() => undefined);
			},
		},
		{
			id: "email",
			icon: <span aria-hidden className="icon-[mdi--email-outline] size-4" />,
			title: t("aboutEmail"),
			description: t("aboutEmailDescription"),
			actionLabel: t("aboutEmailAction"),
			onOpen: openExternal(`mailto:${EMAIL_ADDRESS}`),
		},
		{
			id: "issues",
			icon: <span aria-hidden className="icon-[mdi--bug-outline] size-4" />,
			title: t("aboutIssues"),
			description: t("aboutIssuesDescription"),
			actionLabel: t("aboutIssuesAction"),
			onOpen: openExternal(ASTRAVIA_ISSUES_URL),
		},
		{
			id: "releases",
			icon: <span aria-hidden className="icon-[mdi--tag-outline] size-4" />,
			title: t("aboutReleases"),
			description: t("aboutReleasesDescription"),
			actionLabel: t("aboutReleasesAction"),
			onOpen: openExternal(`${ASTRAVIA_GITHUB_URL}/releases`),
		},
	];

	return (
		<AboutSettingsView
			// 固定用出厂图标的同一张图（monogram-m），尺寸与设置页/侧栏一致（80px squircle）。
			// 上游这里是「当前选中的应用图标」；本仓按需求固定，换回动态只改这一处 key。
			appIcon={
				<span role="img" aria-label="Astravia" className="flex shrink-0">
					<SquircleIcon src={appIconPreview} className="size-20" />
				</span>
			}
			appName="Astravia"
			versionText={updates.currentVersion ? t("aboutVersion", { version: updates.currentVersion }) : ""}
			labels={{
				version: t(SETTINGS_SECTION["about-version"].titleKey),
				community: t(SETTINGS_SECTION["about-community"].titleKey),
				currentVersion: t("appVersion"),
			}}
			sections={{
				version: SETTINGS_SECTION["about-version"],
				community: SETTINGS_SECTION["about-community"],
			}}
			updatesDescription={updates.statusText}
			updatesAction={
				<UpdateCheckerAction
					checking={updates.checking}
					labels={updates.labels}
					onCheck={updates.onCheck}
					onViewCurrent={updates.onViewCurrent}
					phase={updates.phase}
					progress={updates.progress}
				/>
			}
			/*
			 * 详情卡片是下载 / 重启**唯一**的入口——更新对话框目前没有挂载点，所以这张卡片
			 * 不能被当成「重复的残留」删掉：上一版就删过一次，结果是用户看到「有新版本」
			 * 却没有按钮可点。从通用页搬到关于页时整张卡片一起搬，不拆只留按钮。
			 */
			updatesDetail={
				/* 空闲时详情什么都不画，传节点会让版本行多出一条悬空的收尾线。 */
				shouldShowUpdateDetail(updates.phase) ? (
					<UpdateCheckerDetail
						currentVersion={updates.currentVersion}
						labels={updates.labels}
						latestVersion={updates.latestVersion}
						onPrimary={updates.onPrimary}
						phase={updates.phase}
						progress={updates.progress}
						releaseNote={updates.releaseNote}
					/>
				) : undefined
			}
			links={links}
		/>
	);
}
