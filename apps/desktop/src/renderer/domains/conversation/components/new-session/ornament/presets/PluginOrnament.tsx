import { resolvedThemeAtom } from "@shared/store/atoms";
import type { PluginOrnament as PluginOrnamentItem } from "@shared/theme/plugin-decor";
import { useAtomValue } from "jotai";
import { motion } from "motion/react";
import { useOrnamentSlot } from "../useOrnamentSlot";

/** 输入框顶边在插槽容器底边之上的距离，与 MaomaoOrnament 的定位同源。 */
const COMPOSER_EDGE_OFFSET = 19;

/**
 * 插件随包的装饰件：一张静态图，底边落在输入框顶边上，按清单的 `overlap` 往下垂。
 *
 * 高度封顶：宽度由清单限制，但竖长的图会一路顶到标题上。
 */
export function PluginOrnament({
	mounted,
	ornament,
}: {
	mounted: boolean;
	ornament: PluginOrnamentItem;
}): JSX.Element {
	const mode = useAtomValue(resolvedThemeAtom);
	const slot = useOrnamentSlot();

	return (
		<motion.div
			initial={{ opacity: 0 }}
			animate={{ opacity: mounted ? 1 : 0 }}
			transition={{ duration: 0.5, delay: 0.2 }}
			// 容器位置与 MaomaoOrnament 一致，尺寸依据见那边的说明。
			className="pointer-events-none absolute inset-x-0 -bottom-[75px] z-30 h-20 select-none"
			ref={slot.ref}
		>
			{slot.visible ? (
				<img
					alt=""
					className="pointer-events-none absolute right-1 max-h-40 object-contain object-bottom"
					data-testid="plugin-ornament"
					draggable={false}
					src={ornament.image[mode]}
					style={{ width: ornament.width, bottom: COMPOSER_EDGE_OFFSET - ornament.overlap }}
				/>
			) : null}
		</motion.div>
	);
}
