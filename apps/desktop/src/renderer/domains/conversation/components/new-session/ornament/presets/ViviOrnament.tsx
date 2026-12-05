import { motion } from "motion/react";
import type { OrnamentProps } from "../ornament-registry";
import { useOrnamentSlot } from "../useOrnamentSlot";

const MAOMAO_IMAGE_URL = "./new-session/maomao.webp";

/**
 * MaoMao：一张静态图，趴在输入框顶边上，前爪和尾巴垂过边沿。
 *
 * 不再播动画、也不给隐藏按钮：不想要就在「设置 - 外观 - 装饰件」里选「无」。
 */
export function ViviOrnament({ mounted }: OrnamentProps): JSX.Element {
	// 页面被压窄（窗口小、活动面板/侧边栏展开）时插槽放不下素材，整块 MaoMao 不渲染。
	const slot = useOrnamentSlot();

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
					// 让身体底缘压在输入框顶边上。素材是 992×484，128px 宽时高 62.4px（比旧素材更扁），
					// 四边几乎没有透明边，所以图片底边就是身体最低点：容器底在输入框顶边上方 19px，
					// bottom 取 +14px 正好把底边抬到框顶（实测差 0.3px）。换素材先量一次实际位置。
					// 离右缘留 32px，不贴着输入框右角。
					className="pointer-events-none absolute right-8 bottom-[14px] h-auto w-32"
					data-testid="vivi-ornament"
					draggable={false}
					src={MAOMAO_IMAGE_URL}
				/>
			) : null}
		</motion.div>
	);
}
