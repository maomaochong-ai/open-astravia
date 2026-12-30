import { pluginDecorAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { APP_ICON_DEFAULT, type AppIconChoice, type AppIconId, isPluginAppIconId } from "@/shared/app-icon";
import defaultAppIconPreview from "./assets/app-icons/monogram-m.png";

let cachedPreviews: Record<AppIconId, string> | null = null;
let pendingPreviews: Promise<Record<AppIconId, string>> | null = null;

/** 仅按需拉取全量图标预览映射；默认图标直接走静态单图，避免首屏引入 32 张 PNG 引用。 */
export async function loadAppIconPreview(iconId: AppIconId): Promise<string> {
	if (iconId === APP_ICON_DEFAULT) return defaultAppIconPreview;
	if (cachedPreviews) return cachedPreviews[iconId] ?? defaultAppIconPreview;
	if (!pendingPreviews) {
		pendingPreviews = import("./app-icon-previews").then(
			(module) => {
				cachedPreviews = module.APP_ICON_PREVIEWS;
				return module.APP_ICON_PREVIEWS;
			},
			(error: unknown) => {
				pendingPreviews = null;
				throw error;
			},
		);
	}
	const previews = await pendingPreviews;
	return previews[iconId] ?? defaultAppIconPreview;
}

export function getCachedAppIconPreview(iconId: AppIconId): string {
	if (iconId === APP_ICON_DEFAULT) return defaultAppIconPreview;
	return cachedPreviews?.[iconId] ?? defaultAppIconPreview;
}

/** 插件图标直接用包里的图；插件停用时与 Dock 一致，显示默认图标。 */
export function useAppIconPreview(choice: AppIconChoice): string {
	const decor = useAtomValue(pluginDecorAtom);
	const pluginIcon = decor?.appIcons.find((icon) => icon.id === choice);
	const iconId = isPluginAppIconId(choice) ? APP_ICON_DEFAULT : choice;
	const [preview, setPreview] = useState<string>(() => getCachedAppIconPreview(iconId));

	useEffect(() => {
		const cached = getCachedAppIconPreview(iconId);
		if (iconId === APP_ICON_DEFAULT || cachedPreviews) {
			setPreview(cached);
			return;
		}
		let cancelled = false;
		void loadAppIconPreview(iconId).then((resolved) => {
			if (!cancelled) setPreview(resolved);
		});
		return () => {
			cancelled = true;
		};
	}, [iconId]);

	return pluginIcon?.image ?? preview;
}
