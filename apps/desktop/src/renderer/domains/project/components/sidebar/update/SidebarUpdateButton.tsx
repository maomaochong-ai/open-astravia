import { Button } from "@astravia-org/ui/button";
import { type SidebarUpdatePhase, useSidebarUpdateButtonModel } from "./useSidebarUpdateButtonModel";

/** 主色实底加边缘呼吸涟漪（见 styles.css 的 .update-entry-ripple / .update-entry-glow）：更新入口必须一眼可见。 */
const UPDATE_ENTRY_CLASS =
	"no-drag relative rounded-full text-primary-foreground update-entry-ripple hover:bg-transparent hover:text-primary-foreground";

/** 下载中不叠涟漪：进度环本身就是动效，两层一起晃反而看不清进度。 */
const UPDATE_ENTRY_STILL_CLASS =
	"no-drag relative rounded-full text-primary-foreground hover:bg-transparent hover:text-primary-foreground";

/** 失败态用危险色实底，前景色跟随它自己的前景 Token，不借用主色的。 */
const UPDATE_ENTRY_FAILED_CLASS =
	"no-drag relative rounded-full text-destructive-foreground hover:bg-transparent hover:text-destructive-foreground";

const BUTTON_CLASS: Record<SidebarUpdatePhase, string> = {
	available: UPDATE_ENTRY_CLASS,
	downloading: UPDATE_ENTRY_STILL_CLASS,
	ready: UPDATE_ENTRY_CLASS,
	error: UPDATE_ENTRY_FAILED_CLASS,
};

const BACKGROUND_CLASS: Record<SidebarUpdatePhase, string> = {
	available: "update-entry-glow absolute inset-0 rounded-full bg-primary",
	downloading: "absolute inset-0 rounded-full bg-primary",
	ready: "update-entry-glow absolute inset-0 rounded-full bg-primary",
	error: "absolute inset-0 rounded-full bg-destructive",
};

/** 图标沿用上游：有新版本可以装就是同一枚箭头向下，失败态用危险圆圈；下载中交给进度环。 */
const GLYPH_CLASS: Record<Exclude<SidebarUpdatePhase, "downloading">, string> = {
	available: "icon-[solar--arrow-down-linear]",
	ready: "icon-[solar--arrow-down-linear]",
	error: "icon-[solar--danger-circle-linear]",
};

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * 侧栏顶部的更新入口：图标与样式对齐上游（主色实底 + 箭头向下），点击一律打开更新对话框，
 * 下载、看进度、重启、重试都在那里完成。与上游不同的是它在「发现新版本 → 下载完成」这段常驻，
 * 下载中还把进度画在图标上，所以更新过程随时能看到走到哪一步。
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
