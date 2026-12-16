import { Button } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import type { JSX } from "react";
import { EnvironmentShellStageView, shellLabelOf } from "./EnvironmentShellStageView";
import { MotionSelect } from "./MotionSelect";
import { SettingRow } from "./SettingChrome";

/** 一个可选的命令 shell。与 `@astravia/runtime-node` 的 `ShellCandidate` 同形，但不依赖它。 */
export interface EnvironmentShellCandidateView {
	readonly path: string;
	readonly name: string;
	readonly kind: "powershell" | "posix" | "cmd" | "wsl-launcher" | "unknown";
	/** 同种壳的区分名，例如 `PowerShell 7`；有就优先显示它，否则显示 `name`。 */
	readonly qualifier?: string;
	readonly version?: string;
	/** 选了它之后要知道的一句话，例如按哪种语法执行、会读哪份配置。 */
	readonly hint?: string;
}

export interface EnvironmentShellLabels {
	readonly title: string;
	readonly description: string;
	readonly auto: string;
	readonly autoHint: string;
	readonly change: string;
	readonly chooseTitle: string;
	readonly chooseDescription: string;
	readonly close: string;
	readonly empty: string;
	readonly customPath: string;
	readonly customPathPlaceholder: string;
	readonly customPathHint: string;
	readonly save: string;
	readonly refresh: string;
	/** 下拉里代表「自动选择」的那一项的值。 */
	readonly autoValue: string;
	readonly customValue: string;
}

export interface EnvironmentShellRowViewProps {
	/** 当前生效的 shell；`null` 表示自动选择。 */
	readonly current: EnvironmentShellCandidateView | null;
	readonly candidates: readonly EnvironmentShellCandidateView[];
	readonly loading: boolean;
	readonly saving: boolean;
	readonly error: string | null;
	readonly labels: EnvironmentShellLabels;
	/** 选一个路径，`null` 表示「自动选择」。下拉与舞台共用，选了就生效。 */
	readonly onSelect: (path: string | null) => void;
	/** 重新探测这台机器上的壳。 */
	readonly onRefresh: () => void;
}

const TRIGGER_CLASS = "min-w-0 max-w-[200px]";

/**
 * 命令 Shell 行：下拉直接切换，「更改」打开舞台，看每个壳的版本与路径，或填自定义路径。
 *
 * 之前只有一个「更改」按钮，当前是「自动选择」时界面上完全看不到还有哪些壳可选——
 * 用户得先点进去才知道能换。下拉把可选范围直接摆出来，切换是一次点击。
 *
 * 下拉项只放名字。版本号和完整路径都从 `--version` / 候选路径里来的，长度不受控
 * （bash 一行能到 70 字符，cmd 的版本号里还夹着本地化方括号），塞进选项里会把面板撑到
 * 溢出屏幕。当前值的版本与路径改在行下方那一行显示，那里可以换行。
 */
export function EnvironmentShellRowView(props: EnvironmentShellRowViewProps): JSX.Element {
	const { candidates, current, labels, loading, onSelect } = props;
	const value = current?.path ?? labels.autoValue;
	const detail = current ? [current.version, current.path].filter(Boolean).join(" · ") : labels.autoHint;
	// 自定义路径不在候选里：仍要作为一项列出来，否则触发器会显示成「自动选择」，用户以为配置丢了。
	const orphan = current && !candidates.some((candidate) => candidate.path === current.path) ? current : null;
	const options = [
		{ value: labels.autoValue, label: labels.auto },
		...candidates.map((candidate) => ({ value: candidate.path, label: shellLabelOf(candidate) })),
		...(orphan ? [{ value: orphan.path, label: shellLabelOf(orphan) }] : []),
	];

	return (
		<>
			<SettingRow title={labels.title} description={labels.description} border={false}>
				<div className="flex items-center gap-2">
					<MotionSelect
						value={value}
						options={options}
						disabled={loading}
						aria-label={labels.title}
						triggerClassName={TRIGGER_CLASS}
						onValueChange={(next) => onSelect(next === labels.autoValue ? null : next)}
					/>
					<Dialog.Root>
						<Dialog.Trigger asChild>
							<Button type="button" variant="field">
								{labels.change}
							</Button>
						</Dialog.Trigger>
						<EnvironmentShellStageView {...props} />
					</Dialog.Root>
				</div>
			</SettingRow>
			{/* 与 Git 行一致：说明挂在卡片内的 px-5 缩进里，跟着行一起在卡片里成组。 */}
			<div className="px-5 pb-4 text-[12px] leading-relaxed text-muted-foreground">
				<p className="break-all">{detail}</p>
				{current?.hint ? <p className="mt-1">{current.hint}</p> : null}
			</div>
		</>
	);
}
