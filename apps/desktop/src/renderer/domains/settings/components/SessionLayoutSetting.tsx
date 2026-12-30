import {
	defaultSessionLayoutAtom,
	isSessionLayout,
	SESSION_LAYOUTS,
} from "@shared/store/standalone-activity-atoms";
import { MotionSelect, SettingRow } from "@astravia-org/theme-ui/settings";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";

const section = SETTINGS_SECTION["appearance-session-layout"];

/** 会话默认用分屏还是独立模式；手动切换过的会话保持自己的布局。 */
export function SessionLayoutSetting(): JSX.Element {
	const { t } = useTranslation("settings");
	const [layout, setLayout] = useAtom(defaultSessionLayoutAtom);
	const label = t(section.titleKey);
	return (
		<div id={section.id} data-setting-section-id={section.id}>
			<SettingRow title={label} description={t("sessionLayoutHint")}>
				<MotionSelect
					aria-label={label}
					value={layout}
					options={SESSION_LAYOUTS.map((value) => ({ value, label: t(`sessionLayouts.${value}`) }))}
					onValueChange={(next) => {
						if (isSessionLayout(next)) setLayout(next);
					}}
				/>
			</SettingRow>
		</div>
	);
}
