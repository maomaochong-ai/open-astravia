import type { AppIconId } from "@/shared/app-icon";
import appIconArchitectPreview from "./assets/app-icons/architect.png";
import appIconAuditorPreview from "./assets/app-icons/auditor.png";
import appIconBinaryPreview from "./assets/app-icons/binary.png";
import appIconBlackPreview from "./assets/app-icons/black.png";
import appIconCodingPreview from "./assets/app-icons/coding.png";
import appIconCookPreview from "./assets/app-icons/cook.png";
import appIconDarkPreview from "./assets/app-icons/dark.png";
import appIconDesignPreview from "./assets/app-icons/design.png";
import appIconExecutorPreview from "./assets/app-icons/executor.png";
import appIconGamePreview from "./assets/app-icons/game.png";
import appIconLightPreview from "./assets/app-icons/light.png";
import appIconMonogramAPreview from "./assets/app-icons/monogram-a.png";
import appIconMonogramMPreview from "./assets/app-icons/monogram-m.png";
import appIconMonogramMInline from "./assets/app-icons/monogram-m.png?inline";
import appIconOptimizerPreview from "./assets/app-icons/optimizer.png";
import appIconReadPreview from "./assets/app-icons/read.png";
import appIconRedPreview from "./assets/app-icons/red.png";
import appIconResearcherPreview from "./assets/app-icons/researcher.png";
import appIconRouterPreview from "./assets/app-icons/router.png";
import appIconSleepPreview from "./assets/app-icons/sleep.png";
import appIconSportPreview from "./assets/app-icons/sport.png";
import appIconStudyPreview from "./assets/app-icons/study.png";
import appIconSynthesizerPreview from "./assets/app-icons/synthesizer.png";
import appIconTranslatorPreview from "./assets/app-icons/translator.png";
import appIconTravelPreview from "./assets/app-icons/travel.png";
import appIconWorkPreview from "./assets/app-icons/work.png";

/** 每个应用图标的预览图（build/icons 的缩小版），设置页的图标选择器、侧边栏顶栏与关于页共用。 */
export const APP_ICON_PREVIEWS: Record<AppIconId, string> = {
	"monogram-m": appIconMonogramMPreview,
	"monogram-a": appIconMonogramAPreview,
	dark: appIconDarkPreview,
	light: appIconLightPreview,
	red: appIconRedPreview,
	black: appIconBlackPreview,
	binary: appIconBinaryPreview,
	router: appIconRouterPreview,
	researcher: appIconResearcherPreview,
	architect: appIconArchitectPreview,
	executor: appIconExecutorPreview,
	auditor: appIconAuditorPreview,
	optimizer: appIconOptimizerPreview,
	synthesizer: appIconSynthesizerPreview,
	translator: appIconTranslatorPreview,
	coding: appIconCodingPreview,
	design: appIconDesignPreview,
	work: appIconWorkPreview,
	study: appIconStudyPreview,
	read: appIconReadPreview,
	game: appIconGamePreview,
	sport: appIconSportPreview,
	cook: appIconCookPreview,
	travel: appIconTravelPreview,
	sleep: appIconSleepPreview,
};

/**
 * 出厂图标（砖块字母 M）的展示地址。任何要展示「本应用」标识的地方都引用它，
 * 不要再用已经不存在的 `./icon.png` 或旧品牌的 `app-icons/default.png`。
 */
export const APP_ICON_DEFAULT_PREVIEW = APP_ICON_PREVIEWS["monogram-m"];

/**
 * 同一张图的内联 data URL，供要脱离页面继续显示的产物使用
 * （保存成 SVG/PNG 的用量小票、导出的 HTML、拖拽图标）。
 */
export const APP_ICON_DEFAULT_DATA_URL = appIconMonogramMInline;
