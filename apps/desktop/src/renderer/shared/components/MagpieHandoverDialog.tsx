import { MagpieHandoverDialogView } from "@astravia-org/theme-ui/overlays";
import { ProviderIcon } from "@astravia-org/theme-ui/shared";
import { useMagpieHandoverDialogModel } from "./useMagpieHandoverDialogModel";

/**
 * 弹窗顶部展示的应用图标。
 *
 * 与 `build/icon.png` 同一张：应用图标改版时两者要一起换（这是构建产物与渲染层唯一的接触面）。
 */
const ASTRAVIA_ICON_SRC = "./icon.png";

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
