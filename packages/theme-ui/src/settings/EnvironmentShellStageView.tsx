import { Button } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { type JSX, type ReactNode, useState } from "react";
import { StageChoiceCard } from "../shared/StageChoiceCard";
import { StageDialogContent } from "../shared/StageDialogContent";
import type { EnvironmentShellCandidateView, EnvironmentShellRowViewProps } from "./EnvironmentShellRowView";
import { InputField } from "./SettingsFormFields";

/**
 * 下拉、触发器与舞台卡片上显示的名字。
 *
 * 一台机器同时装 pwsh 7 和 Windows PowerShell 是常态，两个都写 `PowerShell` 就没法选；
 * 有区分名就优先用它。版本号本身不进来，单独显示。
 */
export function shellLabelOf(candidate: EnvironmentShellCandidateView): string {
	return candidate.qualifier ?? candidate.name;
}

function ShellCard({
	children,
	detail,
	hint,
	onSelect,
	selected,
}: {
	children: ReactNode;
	detail: string;
	hint?: string;
	onSelect: () => void;
	selected: boolean;
}): JSX.Element {
	return (
		<StageChoiceCard
			role="radio"
			selected={selected}
			onClick={() => {
				if (!selected) onSelect();
			}}
			className="flex w-full flex-col gap-1 px-4 py-3"
		>
			<span className="flex w-full items-baseline justify-between gap-3 text-[13px] font-medium text-foreground">
				{children}
			</span>
			<span className="break-all text-[12px] leading-relaxed text-muted-foreground">{detail}</span>
			{hint ? <span className="text-[12px] leading-relaxed text-muted-foreground">{hint}</span> : null}
		</StageChoiceCard>
	);
}

/**
 * 选命令 Shell 的舞台：左边是这台机器上探测到的壳，右边是说明与自定义路径。
 * 选了立即生效，舞台不关。放在 `Dialog.Root` 里用。
 */
export function EnvironmentShellStageView({
	candidates,
	current,
	error,
	labels,
	loading,
	onRefresh,
	onSelect,
	saving,
}: EnvironmentShellRowViewProps): JSX.Element {
	const [customPath, setCustomPath] = useState("");
	const trimmedPath = customPath.trim();
	// 自定义路径不在候选里：也给它一张选中的卡，否则填完之后看不出已经生效。
	const orphan = current && !candidates.some((candidate) => candidate.path === current.path) ? current : null;
	const shells = orphan ? [...candidates, orphan] : candidates;

	return (
		<StageDialogContent
			closeLabel={labels.close}
			onOpenAutoFocus={(event) => event.preventDefault()}
			artwork={
				// 选中卡片的蓝色描边画在外侧 4px，这里留出余量。
				<div
					role="radiogroup"
					aria-label={labels.title}
					className="flex w-[min(400px,calc(100vw-64px))] flex-col gap-2 p-1.5"
				>
					<ShellCard selected={current === null} detail={labels.autoHint} onSelect={() => onSelect(null)}>
						{labels.auto}
					</ShellCard>
					{shells.map((shell) => (
						<ShellCard
							key={shell.path}
							selected={current?.path === shell.path}
							detail={shell.path}
							hint={shell.hint}
							onSelect={() => onSelect(shell.path)}
						>
							<span className="min-w-0 break-all">{shellLabelOf(shell)}</span>
							{shell.version ? (
								<span className="min-w-0 truncate text-[11px] font-normal text-muted-foreground">
									{shell.version}
								</span>
							) : null}
						</ShellCard>
					))}
					{candidates.length === 0 && !loading ? (
						<p className="px-4 py-2 text-[12px] text-muted-foreground">{labels.empty}</p>
					) : null}
				</div>
			}
		>
			<Dialog.Title className="text-[20px] font-semibold text-foreground">{labels.chooseTitle}</Dialog.Title>
			<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
				{labels.chooseDescription}
			</Dialog.Description>
			<Button type="button" variant="field" disabled={loading} onClick={onRefresh} className="mt-4 self-start">
				<span
					aria-hidden
					className={`icon-[mdi--refresh] h-3.5 w-3.5 text-muted-foreground ${loading ? "animate-spin" : ""}`}
				/>
				{labels.refresh}
			</Button>

			<form
				className="mt-6"
				onSubmit={(event) => {
					event.preventDefault();
					if (trimmedPath && !saving) onSelect(trimmedPath);
				}}
			>
				<div className="text-[12px] font-medium text-foreground">{labels.customPath}</div>
				<div className="mt-1.5 flex items-center gap-2">
					<InputField
						value={customPath}
						onChange={setCustomPath}
						placeholder={labels.customPathPlaceholder}
						aria-label={labels.customPath}
						className="min-w-0 flex-1"
					/>
					<Button type="submit" variant="field" disabled={!trimmedPath || saving}>
						{labels.save}
					</Button>
				</div>
				<p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{labels.customPathHint}</p>
			</form>

			{error ? (
				<p role="alert" className="mt-4 break-words text-[12px] text-destructive">
					{error}
				</p>
			) : null}
		</StageDialogContent>
	);
}
