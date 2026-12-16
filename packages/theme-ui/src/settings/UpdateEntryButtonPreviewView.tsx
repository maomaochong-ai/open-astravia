import { useEffect, useRef, useState, type JSX } from "react";
import { MotionSelect } from "./MotionSelect";
import { SettingRow } from "./SettingChrome";
import { UpdateEntryButtonFace, type UpdateEntryPhase } from "../shared/UpdateEntryButtonFace";
export type { UpdateEntryPhase };

export interface UpdateEntryButtonPreviewState {
	readonly phase: UpdateEntryPhase;
	readonly label: string;
}

export interface UpdateEntryButtonPreviewViewProps {
	readonly states: readonly UpdateEntryButtonPreviewState[];
	readonly selected: UpdateEntryPhase;
	readonly onSelect: (phase: UpdateEntryPhase) => void;
	/** 下载中预览的液面读数 0–100。 */
	readonly downloadingPercent: number;
	readonly previewTitle: string;
	readonly previewLabel: string;
	/** 预览上方那一行设置行的标题，同时作为下拉的无障碍名。 */
	readonly stateLabel: string;
}

const PHASES: readonly UpdateEntryPhase[] = ["available", "downloading", "ready", "error"];

function isUpdateEntryPhase(value: string): value is UpdateEntryPhase {
	return (PHASES as readonly string[]).includes(value);
}

/**
 * 设置页里的更新按钮预览。
 *
 * 版式与「聊天外观」一致：圆角卡片顶部是预览块，下面在设置行里用下拉选择状态。
 * 预览只在滚动进视野时挂载按钮，离开视野就卸载，所以 CSS 无限关键帧只在用户真的看着它时运行；
 * 被选中的状态才渲染，可用与就绪照搬侧栏的涟漪/光晕，静态状态不加任何动画类。
 */
export function UpdateEntryButtonPreviewView({
	states,
	selected,
	onSelect,
	downloadingPercent,
	previewTitle,
	previewLabel,
	stateLabel,
}: UpdateEntryButtonPreviewViewProps): JSX.Element {
	const containerRef = useRef<HTMLDivElement>(null);
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		const element = containerRef.current;
		if (!element) return;
		if (typeof IntersectionObserver === "undefined") {
			setVisible(true);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				setVisible(entries.some((entry) => entry.isIntersecting));
			},
			{ rootMargin: "80px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const active = states.find((state) => state.phase === selected) ?? states[0];
	if (!active) return <div />;
	const percent = Math.min(100, Math.max(0, Math.round(downloadingPercent)));
	return (
		<div ref={containerRef} data-update-button-preview={selected}>
			<div className="px-4 pt-2.5 pb-2 text-[13px] font-medium text-foreground">{previewTitle}</div>
			<div
				className="relative isolate mx-4 mb-3 flex min-h-36 items-center justify-center overflow-hidden rounded-xl bg-background px-5 py-6"
				aria-label={previewLabel}
				role="group"
			>
				{visible ? (
					<div className="flex min-w-0 max-w-full flex-col items-center gap-2">
						<UpdateEntryButtonFace
							phase={active.phase}
							percent={percent}
							label={active.label}
							animated={active.phase === "available" || active.phase === "ready"}
							animateWaterLevel
							size="large"
							tabIndex={-1}
						/>
						<span className="text-[11px] text-muted-foreground">{active.label}</span>
					</div>
				) : (
					<span className="h-4 w-16 rounded bg-muted" aria-hidden="true" />
				)}
			</div>
			<SettingRow title={stateLabel} border={false}>
				<MotionSelect
					aria-label={stateLabel}
					value={active.phase}
					options={states.map((state) => ({ value: state.phase, label: state.label }))}
					onValueChange={(value) => {
						if (isUpdateEntryPhase(value)) onSelect(value);
					}}
				/>
			</SettingRow>
		</div>
	);
}
