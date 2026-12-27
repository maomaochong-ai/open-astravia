import type { OrnamentId } from "@shared/theme/ornament";
import type { DecorSelection, PluginOrnament } from "@shared/theme/plugin-decor";
import { ORNAMENT_MIN_SLOT_WIDTH } from "../constants";

export type HeroOrnamentSelection = DecorSelection<OrnamentId, PluginOrnament>;

export interface OrnamentFootprint {
	/** 装饰件素材宽度（px）。 */
	readonly width: number;
	/** 素材右缘距插槽右边的距离（px）。 */
	readonly rightOffset: number;
	/** 插槽窄于此值时装饰件不渲染（px）。 */
	readonly minSlotWidth: number;
}

/** MaoMao：128px 宽，右锚 4px，插槽低于 ORNAMENT_MIN_SLOT_WIDTH 时收起。 */
export const MAOMAO_FOOTPRINT: OrnamentFootprint = {
	width: 128,
	rightOffset: 4,
	minSlotWidth: ORNAMENT_MIN_SLOT_WIDTH,
};

/** 马里奥：一排三块砖 120px 宽，右锚 8px，门槛比 MaoMao 窄一档（420）。 */
export const MARIO_FOOTPRINT: OrnamentFootprint = {
	width: 120,
	rightOffset: 8,
	minSlotWidth: 420,
};

/** 插件装饰件与 MaoMao 同锚点：右锚 4px，默认按 ORNAMENT_MIN_SLOT_WIDTH 收起。 */
export const PLUGIN_ORNAMENT_RIGHT_OFFSET = 4;

/** 选项行与装饰件之间必须留出的安全间距（px），避免最后一个 chip 贴到素材边缘。 */
export const ORNAMENT_SAFE_GAP = 8;

export function ornamentFootprint(ornament: HeroOrnamentSelection): OrnamentFootprint | null {
	if (ornament.kind === "pending") return null;
	if (ornament.kind === "plugin") {
		return {
			width: ornament.item.width,
			rightOffset: PLUGIN_ORNAMENT_RIGHT_OFFSET,
			minSlotWidth: ORNAMENT_MIN_SLOT_WIDTH,
		};
	}
	switch (ornament.id) {
		case "none":
			return null;
		case "maomao":
		case "maomao-winter":
			return MAOMAO_FOOTPRINT;
		case "mario":
			return MARIO_FOOTPRINT;
	}
}

/**
 * 选项行右侧需要为装饰件让出的宽度（px）。
 *
 * 装饰件右锚在 hero 插槽右边、与选项行共用同一个 max-w-2xl 容器；不预留的话，
 * 行内 chip 会伸到素材下面被挡住。插槽未测量或窄到装饰件收起时返回 0。
 */
export function ornamentReservedWidth(ornament: HeroOrnamentSelection, slotWidth: number | null): number {
	const footprint = ornamentFootprint(ornament);
	if (!footprint || slotWidth === null || slotWidth < footprint.minSlotWidth) return 0;
	return footprint.width + footprint.rightOffset + ORNAMENT_SAFE_GAP;
}
