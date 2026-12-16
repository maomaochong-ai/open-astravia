import { ExperimentalBadge } from "@astravia-org/theme-ui/shared";
import { useTranslation } from "react-i18next";

/** Marks codemode as experimental wherever it shows up: entry card, turn card and detail stage. */
export function CodemodeBadge(): JSX.Element {
	const { t } = useTranslation("chat");
	return <ExperimentalBadge label={t("codemodeTurn.badge")} />;
}
