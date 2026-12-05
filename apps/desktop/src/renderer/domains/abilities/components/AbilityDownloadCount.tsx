import { useTranslation } from "react-i18next";

/** 数字来自分发渠道的下载计数，含更新与重装，不代表安装人数。 */
export function AbilityDownloadCount({ count }: { count: number }): JSX.Element | null {
	const { t } = useTranslation("abilities");
	if (count <= 0) return null;
	const label = t("card.downloads", { value: count.toLocaleString() });
	return (
		<span
			title={label}
			className="inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-muted-foreground/70"
		>
			<span aria-hidden className="icon-[solar--download-minimalistic-linear] h-3 w-3" />
			<span aria-hidden>{count.toLocaleString()}</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}
