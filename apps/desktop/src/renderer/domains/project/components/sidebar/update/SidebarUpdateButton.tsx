import { Button } from "@astravia-org/ui/button";
import { type SidebarUpdatePhase, useSidebarUpdateButtonModel } from "./useSidebarUpdateButtonModel";

/** 主色实底加边缘呼吸涟漪（见 styles.css 的 .update-entry-ripple / .update-entry-glow）：更新入口必须一眼可见。 */
const UPDATE_ENTRY_CLASS =
	"no-drag relative rounded-full text-primary-foreground hover:bg-transparent hover:text-primary-foreground";

/** 失败态用危险色实底，前景色跟随它自己的前景 Token，不借用主色的。 */
const UPDATE_ENTRY_FAILED_CLASS =
	"no-drag relative rounded-full text-destructive-foreground hover:bg-transparent hover:text-destructive-foreground";

/** 有新版本可用、或已经下载就绪时才荡漾：下载中与失败靠形态本身表达，不再叠加第二套动效。 */
const BUTTON_CLASS: Record<SidebarUpdatePhase, string> = {
	available: `${UPDATE_ENTRY_CLASS} update-entry-ripple`,
	downloading: UPDATE_ENTRY_CLASS,
	ready: `${UPDATE_ENTRY_CLASS} update-entry-ripple`,
	error: UPDATE_ENTRY_FAILED_CLASS,
};

const BACKGROUND_CLASS: Record<SidebarUpdatePhase, string> = {
	available: "update-entry-glow absolute inset-0 rounded-full bg-primary",
	downloading: "absolute inset-0 rounded-full bg-primary",
	ready: "update-entry-glow absolute inset-0 rounded-full bg-primary",
	error: "absolute inset-0 rounded-full bg-destructive",
};

const GLYPH_CLASS: Record<Exclude<SidebarUpdatePhase, "downloading">, string> = {
	available: "icon-[solar--download-linear]",
	ready: "icon-[solar--restart-linear]",
	error: "icon-[solar--refresh-linear]",
};

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * 侧栏顶部的更新入口：从「发现新版本」到「下载完成」一直常驻，每个阶段显示该阶段的状态，
 * 并给出该阶段唯一能做的那件事（下载 / 看进度 / 重启 / 重试）。
 */
export function SidebarUpdateButton(): JSX.Element | null {
	const model = useSidebarUpdateButtonModel();

	if (!model) return null;

	return (
		<Button
			type="button"
			variant="ghost"
			size="icon-xs"
			onClick={model.onOpen}
			title={model.label}
			aria-label={model.label}
			className={BUTTON_CLASS[model.phase]}
		>
			<span aria-hidden="true" className={BACKGROUND_CLASS[model.phase]} />
			{model.phase === "downloading" ? (
				<ProgressRing percent={model.percent} />
			) : (
				<span aria-hidden="true" className={`${GLYPH_CLASS[model.phase]} relative size-3.5`} />
			)}
		</Button>
	);
}

/** 下载进度：实底圆上叠一圈与文字同色的弧，读数由按钮的 aria-label 承担。 */
function ProgressRing({ percent }: { percent: number }): JSX.Element {
	return (
		<svg aria-hidden="true" viewBox="0 0 24 24" className="absolute inset-0 size-6 -rotate-90 text-primary-foreground">
			<circle cx="12" cy="12" r={RING_RADIUS} fill="none" stroke="currentColor" strokeWidth="2" opacity={0.3} />
			<circle
				cx="12"
				cy="12"
				r={RING_RADIUS}
				fill="none"
				stroke="currentColor"
				strokeDasharray={RING_CIRCUMFERENCE}
				strokeDashoffset={RING_CIRCUMFERENCE * (1 - percent / 100)}
				strokeLinecap="round"
				strokeWidth="2"
				style={{ transition: "stroke-dashoffset 200ms ease-out" }}
			/>
		</svg>
	);
}
