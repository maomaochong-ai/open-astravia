import { useAtom } from "jotai";
import { APP_ICON_DEFAULT, type AppIconChoice } from "../../../shared/app-icon";
import { appIconIdAtom } from "../store/atoms";

/** 当前应用图标；读到主进程的选择之前按默认图标处理。 */
export function useAppIcon(): { iconId: AppIconChoice; setIcon: (id: AppIconChoice) => void } {
	const [iconId, setIcon] = useAtom(appIconIdAtom);
	return { iconId: iconId ?? APP_ICON_DEFAULT, setIcon };
}
