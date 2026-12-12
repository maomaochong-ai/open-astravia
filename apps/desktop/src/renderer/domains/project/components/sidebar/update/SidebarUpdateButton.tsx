import { Button } from "@astravia-org/ui/button";
import { type SidebarUpdatePhase, useSidebarUpdateButtonModel } from "./useSidebarUpdateButtonModel";

/** 主色实底加边缘呼吸涟漪（见 styles.css 的 .update-entry-ripple / .update-entry-glow）：更新入口必须一眼可见。 */
const UPDATE_ENTRY_CLASS =
	"no-drag relative rounded-full text-primary-foreground update-entry-ripple hover:bg-transparent hover:text-primary-foreground";

/** 下载中的动效是液面本身，不叠涟漪：两层一起动反而看不清走到哪。 */
const UPDATE_ENTRY_STILL_CLASS =
	"no-drag relative rounded-full text-primary-foreground hover:bg-transparent hover:text-primary-foreground";

/** 已就绪要表达「等你重启」，不是「还有东西可下」：换重启箭头，外圈光晕呼吸一次。 */
const UPDATE_ENTRY_READY_CLASS =
	"no-drag relative rounded-full text-primary-foreground update-entry-halo hover:bg-transparent hover:text-primary-foreground";

/** 失败不进主色实底：1.5px 危险色描边即可，不与「有新版本」抢同一块高亮。
    描边走内阴影而不是 ring：ring 默认画在盒外，会让 25px 的图标位在行里凭空变粗一圈。 */
const UPDATE_ENTRY_FAILED_CLASS =
	"no-drag relative rounded-full text-destructive shadow-[inset_0_0_0_1.5px_var(--color-destructive)] hover:bg-transparent hover:text-destructive";

const BUTTON_CLASS: Record<SidebarUpdatePhase, string> = {
	available: UPDATE_ENTRY_CLASS,
	downloading: UPDATE_ENTRY_STILL_CLASS,
	ready: UPDATE_ENTRY_READY_CLASS,
	error: UPDATE_ENTRY_FAILED_CLASS,
};

/** 底盘：圆裁切层。下载中的液面必须被它裁住，否则会露出方角。 */
const SURFACE_CLASS = "absolute inset-0 overflow-hidden rounded-full";

const FACE_CLASS: Record<SidebarUpdatePhase, string> = {
	available: "absolute inset-0 bg-primary",
	downloading: "absolute inset-0 bg-primary",
	ready: "absolute inset-0 bg-primary",
	error: "hidden",
};

/** 图标沿用上游箭头；就绪换成重启，失败态用危险圆圈。下载中没有图标，交给液面。 */
const GLYPH_CLASS: Record<Exclude<SidebarUpdatePhase, "downloading">, string> = {
	available: "icon-[solar--arrow-down-linear]",
	ready: "icon-[solar--restart-linear]",
	error: "icon-[solar--danger-circle-linear]",
};

/**
 * 侧栏顶部的更新入口：图标与样式对齐上游（主色实底 + 箭头向下），点击一律打开更新对话框，
 * 下载、看进度、重启、重试都在那里完成。与上游不同的是它在「发现新版本 → 下载完成」这段常驻，
 * 下载中把进度画成**液面**：亮面自下而上长满，既不是转圈的环，25px 内也能读出走到哪。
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
			<span aria-hidden="true" className={SURFACE_CLASS}>
				<span className={FACE_CLASS[model.phase]} />
				{model.phase === "downloading" && <WaterLevel percent={model.percent} />}
			</span>
			{model.phase === "downloading" ? null : (
				<span aria-hidden="true" className={`${GLYPH_CLASS[model.phase]} relative size-3.5`} />
			)}
		</Button>
	);
}

/**
 * 液面进度：未下载的那部分压到画布色（暗面），剩下的亮面就是已下载量。
 * 用 background 而不是黑色：深色主题下它就是「空掉的暗面」，浅色主题下变成「还没填的部分」，
 * 两边都不需要第二套色值。分界处留 1px 液面线；100% 时高度归零，亮线一起消失。
 */
function WaterLevel({ percent }: { percent: number }): JSX.Element {
	const remaining = 100 - percent;
	return (
		<>
			<span className="absolute inset-x-0 top-0 bg-background/50" style={{ height: `${remaining}%` }} />
			{percent > 0 && percent < 100 && (
				<span
					className="absolute inset-x-0 h-px -translate-y-px bg-primary-foreground/60"
					style={{ top: `${remaining}%` }}
				/>
			)}
		</>
	);
}
