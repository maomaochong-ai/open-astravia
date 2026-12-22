import {
	CopyButton as ThemeCopyButton,
	RelativeTimeLabel as ThemeRelativeTimeLabel,
	formatDuration,
	formatTime,
} from "@astravia-org/theme-ui/chat/MessageActions";
import { useTranslation } from "react-i18next";

export { formatDuration, formatTime };

/** 回复结束多久了。写法跟随界面语言（theme-ui 不依赖 i18n，语言由这里传入）。 */
export function RelativeTimeLabel({ endedAt }: { endedAt: number }): JSX.Element | null {
	const { i18n } = useTranslation("chat");
	return <ThemeRelativeTimeLabel endedAt={endedAt} locale={i18n.language} />;
}

export function CopyButton({
	getText,
	onCopy,
}: {
	getText: () => string;
	onCopy?: () => void | Promise<void>;
}): JSX.Element {
	const { t } = useTranslation("chat");
	return (
		<ThemeCopyButton
			getText={getText}
			onCopy={onCopy}
			labels={{
				copy: t("messageList.copyButton.copy"),
				copied: t("messageList.copyButton.copied"),
			}}
		/>
	);
}
