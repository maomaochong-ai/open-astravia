import { useHeroOrnament } from "@shared/hooks/useHeroOrnament";
import { motion } from "motion/react";
import type { MouseEvent } from "react";
import type { OrnamentProps } from "../ornament-registry";
import { useOrnamentSlot } from "../useOrnamentSlot";

const MAOMAO_IMAGE_URL = "./new-session/maomao.webp";
const MAOMAO_WINTER_IMAGE_URL = "./new-session/maomao-winter.webp";

/**
 * 两张素材底边留白不同：
 * - 经典 MaoMao（992×484）底边就是身体最低点，用 bottom-[14px] 把底边抬到输入框顶边；
 * - 冬季毛毛虫（480×270）底部留了约 16px 透明边（与上游冬季素材同规格），同样宽度下
 *   身体底缘比图底高约 4px，所以用 bottom-[10px] 落在同一条顶边线上。
 */
const CLASSIC = { src: MAOMAO_IMAGE_URL, offsetClassName: "bottom-[14px]" } as const;
const WINTER = { src: MAOMAO_WINTER_IMAGE_URL, offsetClassName: "bottom-[10px]" } as const;

/**
 * MaoMao：一张静态图，趴在输入框顶边上，前爪和尾巴垂过边沿。
 *
 * 右键装饰件可在经典 MaoMao 与戴圣诞帽的冬季毛毛虫之间快速切换。
 */
export function MaomaoOrnament({ mounted, autoplay }: OrnamentProps): JSX.Element {
	return <MaomaoFigure mounted={mounted} autoplay={autoplay} {...CLASSIC} switchTo="maomao-winter" />;
}

/** 冬季 MaoMao：戴圣诞帽的毛毛虫；输入框上的积雪与冰霜由 WinterComposerDecor 画。 */
export function MaomaoWinterOrnament({ mounted, autoplay }: OrnamentProps): JSX.Element {
	return <MaomaoFigure mounted={mounted} autoplay={autoplay} {...WINTER} switchTo="maomao" />;
}

function MaomaoFigure({
	mounted,
	offsetClassName,
	src,
	switchTo,
}: OrnamentProps & { readonly offsetClassName: string; readonly src: string; readonly switchTo: "maomao" | "maomao-winter" }): JSX.Element {
	const slot = useOrnamentSlot();
	const { setOrnament } = useHeroOrnament();
	const quickSwitch = (event: MouseEvent<HTMLImageElement>) => {
		event.preventDefault();
		event.stopPropagation();
		setOrnament(switchTo);
	};

	return (
		<motion.div
			initial={{ opacity: 0 }}
			animate={{ opacity: mounted ? 1 : 0 }}
			transition={{ duration: 0.5, delay: 0.2 }}
			// 锚在 hero 根节点上，往下越「hero mb-3(12) + 选项行 h-7(28) + 行 mb-4(16)」共 56px，
			// 再往下 19px 到容器底 → 75px。选项行尺寸变了要同步这里。
			className="pointer-events-none absolute inset-x-0 -bottom-[75px] z-30 h-20 select-none"
			ref={slot.ref}
		>
			{slot.visible ? (
				<img
					alt=""
					// 让身体底缘压在输入框顶边上；离右缘留 32px，不贴着输入框右角。
					className={`pointer-events-auto absolute right-8 h-auto w-32 cursor-pointer ${offsetClassName}`}
					data-testid="maomao-ornament"
					draggable={false}
					onContextMenu={quickSwitch}
					src={src}
				/>
			) : null}
		</motion.div>
	);
}
