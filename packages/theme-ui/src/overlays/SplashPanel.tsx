import { cn, GLASS_PANEL_CLASS, OVERLAY_BACKDROP_CLASS } from "@astravia-org/ui/utils";
import { AnimatePresence, motion } from "motion/react";
import { type JSX, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ThemeSurface } from "../appearance/ThemeSurface";
import "./command-menu.css";

/**
 * 居中偏上的 Splash 面板外壳：遮罩 + 入场动效 + 高光边 + 主题 surface 槽位。
 * 「添加项目」「管理会话」这类多步面板共用这一份，外壳样式只在这里改一次。
 *
 * 自己 portal 到 body：宿主可能把它挂在侧栏之类带 transform / contain 的祖先里，
 * 那样 `fixed` 会相对祖先定位，面板就缩在侧栏里了。
 *
 * 只管外壳：头部（搜索框 / 标题）、内容与底栏都由调用方传入，键盘导航与关闭快捷键
 * 由宿主负责，本组件只处理点击遮罩关闭。
 * 面板顶部对齐而非垂直居中：内容条数会变，垂直居中会让头部随内容上下跳。
 */

/** 关闭后最迟多久清掉面板，略长于退场动画。 */
const EXIT_DEADLINE_MS = 400;

export interface SplashPanelProps {
	readonly open: boolean;
	readonly onClose: () => void;
	/** 无障碍名称（对话框的 aria-label）。 */
	readonly label: string;
	/** 顶部区域，例如搜索框或标题；与内容之间由调用方自带分隔。 */
	readonly header?: ReactNode;
	readonly children: ReactNode;
	/** 底部提示栏。 */
	readonly footer?: ReactNode;
	/** 面板宽度（CSS 值），默认 640px 与命令面板一致。 */
	readonly width?: string;
}

export function SplashPanel({
	open,
	onClose,
	label,
	header,
	children,
	footer,
	width = "640px",
}: SplashPanelProps): JSX.Element {
	const overlayRef = useRef<HTMLDivElement | null>(null);

	// 进场动画还没起步就关闭时，motion 不会报告退场结束，透明的全屏遮罩会一直挡住窗口。
	// 到点换掉 key 整个重建；正常退场时里面早已清空，这一步没有可见变化。
	const [generation, setGeneration] = useState(0);
	const wasOpenRef = useRef(open);
	useEffect(() => {
		const closing = wasOpenRef.current && !open;
		wasOpenRef.current = open;
		if (!closing) return;
		const timer = setTimeout(() => setGeneration((value) => value + 1), EXIT_DEADLINE_MS);
		return () => clearTimeout(timer);
	}, [open]);

	return createPortal(
		<AnimatePresence key={generation}>
			{open && (
				<motion.div
					ref={overlayRef}
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.14 }}
					// 与 CommandMenuView / ConfirmDialogView 同因：portal 到 body 后需显式恢复指针事件。
					data-slot="splash-overlay"
					className={cn(
						// no-drag
						// 蒙层盖在上面也点不掉。标成 no-drag 后这块空白才归页面，与文件预览等模态一致。
						"no-drag pointer-events-auto fixed inset-0 z-[100] flex items-start justify-center pt-[12vh]",
						OVERLAY_BACKDROP_CLASS,
					)}
					onMouseDown={(event) => {
						if (event.target === overlayRef.current) onClose();
					}}
				>
					<motion.div
						role="dialog"
						aria-modal="true"
						aria-label={label}
						initial={{ opacity: 0, scale: 0.96, y: -8 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.96, y: -8 }}
						transition={{ duration: 0.16, ease: [0.25, 0.1, 0.25, 1] }}
						style={{ width: `min(${width}, calc(100vw - 32px))` }}
						data-slot="splash-panel"
						className={cn("command-menu-sheen relative flex flex-col rounded-2xl", GLASS_PANEL_CLASS)}
					>
						<ThemeSurface slot="root.commandMenu.panel" />
						<div className="relative z-10 flex min-h-0 flex-col">
							{header}
							{children}
							{footer}
						</div>
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
}
