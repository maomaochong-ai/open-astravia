import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from "@astravia-org/ui";
import { useState } from "react";
import { InputField } from "./SettingsFormFields";
import type { EnvironmentShellModel } from "./useEnvironmentShellModel";

/**
 * 选命令 Shell。
 *
 * 候选来自主进程的真实探测，所以用户看到的每一项都是「这台机器上确实存在」的壳。
 * 自定义路径留作兜底：装在非标准位置、又没进 PATH 的壳仍能填。
 */
export function EnvironmentShellDialog({ model }: { model: EnvironmentShellModel }): JSX.Element {
	const { labels, candidates, current, saving, actions } = model;
	const [customPath, setCustomPath] = useState("");

	return (
		<Dialog open={model.pickerOpen} onOpenChange={(next) => (next ? actions.openPicker() : actions.closePicker())}>
			<DialogContent className="max-h-[min(90vh,640px)] overflow-y-auto sm:max-w-[520px]">
				<DialogHeader className="pr-6 text-left">
					<DialogTitle className="text-base font-semibold tracking-tight text-foreground">
						{labels.chooseTitle}
					</DialogTitle>
					<p className="text-[12px] text-muted-foreground">{labels.chooseDescription}</p>
				</DialogHeader>

				<div className="flex flex-col gap-2">
					<button type="button" className={rowClass(current === null)} onClick={() => void actions.choose(null)}>
						<span className="text-[13px] text-foreground">{labels.auto}</span>
						<span className="text-[11px] text-muted-foreground">{labels.autoHint}</span>
					</button>

					{candidates.length === 0 && !model.loading && (
						<p className="px-1 text-[12px] text-muted-foreground">{labels.empty}</p>
					)}

					{candidates.map((candidate) => (
						<button
							key={candidate.path}
							type="button"
							className={rowClass(current?.path === candidate.path)}
							onClick={() => void actions.choose(candidate.path)}
						>
							<span className="flex items-center justify-between gap-2">
								<span className="text-[13px] text-foreground">{candidate.name}</span>
								{candidate.version && (
									<span className="truncate text-[11px] text-muted-foreground">{candidate.version}</span>
								)}
							</span>
							<span className="break-all text-[11px] text-muted-foreground">{candidate.path}</span>
							{candidate.kind === "posix" && (
								<span className="text-[11px] text-muted-foreground">{labels.posixHint}</span>
							)}
						</button>
					))}
				</div>

				<div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-3">
					<span className="text-[12px] font-medium text-foreground">{labels.customPath}</span>
					<div className="flex items-center gap-2">
						<InputField
							value={customPath}
							onChange={setCustomPath}
							placeholder={labels.customPathPlaceholder}
							aria-label={labels.customPath}
						/>
						<Button
							type="button"
							variant="primary"
							size="sm"
							disabled={customPath.trim().length === 0 || saving}
							onClick={() => void actions.choose(customPath.trim())}
						>
							{labels.save}
						</Button>
					</div>
					<span className="text-[11px] text-muted-foreground">{labels.customPathHint}</span>
				</div>

				{model.error && (
					<p role="alert" className="text-[12px] text-destructive">
						{model.error}
					</p>
				)}

				<div className="flex items-center justify-between pt-1">
					<button
						type="button"
						className="text-[12px] text-muted-foreground underline-offset-2 hover:underline"
						onClick={actions.refresh}
					>
						{labels.refresh}
					</button>
					<Button type="button" variant="ghost" size="sm" onClick={actions.closePicker}>
						{labels.cancel}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}

function rowClass(selected: boolean): string {
	return [
		"flex w-full flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
		selected ? "border-primary/50 bg-accent" : "border-border hover:bg-accent",
	].join(" ");
}
