import { MagpieHandoverDialogView } from "@astravia-org/theme-ui/overlays";
import { ProviderIcon } from "@astravia-org/theme-ui/shared";
// 直接引用设置页的出厂图标预览（砖块字母 M）：它就是要显示的标识。
// 不再拷一份到 public/——拷贝会随品牌改版分叉，而这里引用的是同一个文件。
import { APP_ICON_DEFAULT_PREVIEW } from "@domains/settings/app-icon-previews";
import { useMagpieHandoverDialogModel } from "./useMagpieHandoverDialogModel";

/** 弹窗顶部展示的应用图标（出厂图标，与设置页预览同一张）。 */
const ASTRAVIA_ICON_SRC = APP_ICON_DEFAULT_PREVIEW;

/** 升级后告诉老用户:Magpie 改由 Magpie 在其 Agents 页接入 Astravia。 */
export function MagpieHandoverDialog(): JSX.Element {
	const model = useMagpieHandoverDialogModel();
	return (
		<MagpieHandoverDialogView
			{...model}
			astraviaIcon={<img src={ASTRAVIA_ICON_SRC} alt="Astravia" draggable={false} className="size-full object-cover select-none" />}
			magpieIcon={<ProviderIcon symbol="magpie" className="size-10" />}
		/>
	);
}
