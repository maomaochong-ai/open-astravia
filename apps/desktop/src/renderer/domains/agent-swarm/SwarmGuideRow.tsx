import { SettingRow } from "@astravia-org/theme-ui/settings";
import { Button } from "@astravia-org/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SwarmGuideStage } from "./SwarmGuideStage";

/** 设置页蜂巢模式里的一行：打开「了解蜂巢模式」舞台。 */
export function SwarmGuideRow(): JSX.Element {
	const { t } = useTranslation("agent-swarm");
	const [open, setOpen] = useState(false);
	return (
		<>
			<SettingRow title={t("guide.title")} border={false}>
				<Button size="sm" variant="secondary" aria-label={t("guide.title")} onClick={() => setOpen(true)}>
					{t("guide.open")}
				</Button>
			</SettingRow>
			{open ? <SwarmGuideStage onClose={() => setOpen(false)} /> : null}
		</>
	);
}
