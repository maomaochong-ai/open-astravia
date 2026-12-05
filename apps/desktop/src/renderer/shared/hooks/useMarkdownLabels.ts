import type { MarkdownLabels } from "@astravia-org/theme-ui/markdown";
import { isMac, isWindows } from "@shared/lib/platform";
import { linkOpenTargetAtom } from "@shared/store/browser-atoms";
import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

export function useMarkdownLabels(): MarkdownLabels {
	const { t } = useTranslation("chat");
	const linkOpenTarget = useAtomValue(linkOpenTargetAtom);
	return useMemo(
		() => ({
			copy: t("copyButton.label"),
			copied: t("copyButton.copied"),
			fileLink: {
				open: t("markdown.openFile"),
				reveal: isMac
					? t("markdown.revealInFinder")
					: isWindows
						? t("markdown.revealInExplorer")
						: t("markdown.revealInFileManager"),
			},
			// 第一项永远是当前默认方式，第二项是另一种，跟随「链接打开方式」设置互换。
			urlLink: {
				open:
					linkOpenTarget === "system" ? t("markdown.openLinkInSystemBrowser") : t("markdown.openLinkInAstravia"),
				openAlternate:
					linkOpenTarget === "system" ? t("markdown.openLinkInAstravia") : t("markdown.openLinkInSystemBrowser"),
				copy: t("markdown.copyLink"),
			},
			rich: {
				preview: t("markdown.preview"),
				source: t("markdown.source"),
				run: t("markdown.run"),
				stop: t("markdown.stop"),
				waiting: t("markdown.waiting"),
				paused: t("markdown.paused"),
				tooLarge: t("markdown.tooLarge"),
				failed: t("markdown.failed"),
				staticHtml: t("markdown.staticHtml"),
				running: t("markdown.running"),
				svg: t("markdown.svg"),
				html: t("markdown.html"),
				loading: t("markdown.loading"),
				retry: t("markdown.retry"),
				enlarge: t("markdown.enlarge"),
				copyImage: t("markdown.copyImage"),
				save: t("markdown.save"),
				diagram: t("markdown.diagram"),
				imageFailed: t("markdown.imageFailed"),
				actionFailed: t("markdown.actionFailed"),
			},
		}),
		[linkOpenTarget, t],
	);
}
