import type { JSX } from "react";
import { SettingRow } from "./SettingChrome";

/** 一个可选的命令 shell。与 `@astravia/runtime-node` 的 `ShellCandidate` 同形，但不依赖它。 */
export interface EnvironmentShellCandidateView {
	readonly path: string;
	readonly name: string;
	readonly kind: "powershell" | "posix" | "cmd" | "wsl-launcher" | "unknown";
	readonly version?: string;
}

export interface EnvironmentShellLabels {
	readonly title: string;
	readonly description: string;
	readonly auto: string;
	readonly autoHint: string;
	readonly change: string;
	readonly chooseTitle: string;
	readonly chooseDescription: string;
	readonly cancel: string;
	readonly empty: string;
	readonly customPath: string;
	readonly customPathPlaceholder: string;
	readonly customPathHint: string;
	readonly save: string;
	/** POSIX 壳的补充说明：命令语法会跟着变。 */
	readonly posixHint: string;
	readonly refresh: string;
}

export interface EnvironmentShellRowViewProps {
	/** 当前生效的 shell；`null` 表示自动选择。 */
	readonly current: EnvironmentShellCandidateView | null;
	readonly candidates: readonly EnvironmentShellCandidateView[];
	readonly loading: boolean;
	readonly labels: EnvironmentShellLabels;
	readonly onChange: () => void;
	readonly onClear: () => void;
}

/**
 * 命令 Shell 行：显示当前用的是哪个壳，并给一个「更改」入口。
 *
 * 与 Git 行同一个结构：状态在左，操作在右。区别是这里没有「安装」——shell 不是我们托管
 * 的东西，用户装什么就用什么，我们只负责找出来让他选。
 */
export function EnvironmentShellRowView({
	current,
	loading,
	labels,
	onChange,
	onClear,
}: EnvironmentShellRowViewProps): JSX.Element {
	const stateText = loading ? "…" : current ? current.name : labels.auto;
	const detail = current ? [current.version, current.path].filter(Boolean).join(" · ") : labels.autoHint;
	const isPosix = current?.kind === "posix";

	return (
		<>
			<SettingRow title={labels.title} description={labels.description} border={false}>
				<div className="flex items-center gap-3">
					<div className="flex items-center gap-1.5">
						<span
							className={
								current
									? "icon-[mdi--check-circle] h-4 w-4 text-emerald-500"
									: "icon-[mdi--cog-outline] h-4 w-4 text-muted-foreground"
							}
						/>
						<span className="text-[12px] text-foreground">{stateText}</span>
					</div>
					<button
						type="button"
						className="flex items-center gap-1.5 rounded-lg border border-input bg-secondary px-3 py-1.5 text-[12px] text-foreground transition-colors hover:bg-accent"
						onClick={onChange}
					>
						<span className="icon-[mdi--swap-horizontal] h-3.5 w-3.5 text-muted-foreground" />
						{labels.change}
					</button>
					{current && (
						<button
							type="button"
							className="text-[12px] text-muted-foreground underline-offset-2 hover:underline"
							onClick={onClear}
						>
							{labels.auto}
						</button>
					)}
				</div>
			</SettingRow>
			<div className="px-5 pb-4 text-[12px] leading-relaxed text-muted-foreground">
				<p className="break-all">{detail}</p>
				{isPosix && <p className="mt-1">{labels.posixHint}</p>}
			</div>
		</>
	);
}
