import { Button } from "@astravia-org/ui/button";
import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Switch } from "@astravia-org/ui/switch";
import { Dialog } from "radix-ui";
import { type JSX, type ReactNode, useId } from "react";
import { StageChoiceCard } from "../shared/StageChoiceCard";
import { StageDialogContent } from "../shared/StageDialogContent";

export interface FileExplorerSettingsViewProps {
	showHidden: boolean;
	exclude: string;
	iconTheme: string;
	themes: readonly { id: string; label: string; preview?: ReactNode }[];
	error: string | null;
	labels: {
		title: string;
		description: string;
		close: string;
		showHidden: string;
		exclude: string;
		excludeHint: string;
		iconTheme: string;
		save: string;
		reset: string;
	};
	onShowHiddenChange(value: boolean): void;
	onExcludeChange(value: string): void;
	onSaveExclude(): void;
	onIconThemeChange(value: string): void;
	onReset(): void;
}

export function FileExplorerSettingsView(props: FileExplorerSettingsViewProps): JSX.Element {
	const id = useId();
	const themeLabelId = `${id}-theme-label`;
	return (
		<Dialog.Root>
			<Dialog.Trigger asChild>
				<ButtonGroupItem
					title={props.labels.title}
					aria-label={props.labels.title}
					icon={<span aria-hidden className="icon-[solar--settings-linear] size-4" />}
				/>
			</Dialog.Trigger>
			<StageDialogContent
				closeLabel={props.labels.close}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="w-[min(320px,calc(100vw-64px))] p-1.5">
						<div
							id={themeLabelId}
							className="px-2 pb-2 text-[11px] font-medium tracking-wide text-muted-foreground"
						>
							{props.labels.iconTheme}
						</div>
						<div role="radiogroup" aria-labelledby={themeLabelId} className="flex flex-col gap-2">
							{props.themes.map((theme) => {
								const selected = theme.id === props.iconTheme;
								return (
									<StageChoiceCard
										key={theme.id}
										role="radio"
										aria-label={theme.label}
										selected={selected}
										onClick={() => {
											if (!selected) props.onIconThemeChange(theme.id);
										}}
										className="flex w-full items-center gap-3 px-3.5 py-2.5"
									>
										<span aria-hidden className="flex shrink-0 items-center gap-1.5">
											{theme.preview}
										</span>
										<span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
											{theme.label}
										</span>
										<span
											aria-hidden
											className={
												selected
													? "icon-[solar--check-circle-bold] h-4 w-4 shrink-0 text-blue-500"
													: "h-4 w-4 shrink-0"
											}
										/>
									</StageChoiceCard>
								);
							})}
						</div>
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold text-foreground">{props.labels.title}</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{props.labels.description}
				</Dialog.Description>

				<div className="mt-6 flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2.5 dark:bg-card">
					<label htmlFor={`${id}-hidden`} className="text-[12px] font-medium text-foreground">
						{props.labels.showHidden}
					</label>
					<Switch id={`${id}-hidden`} checked={props.showHidden} onCheckedChange={props.onShowHiddenChange} />
				</div>

				<div className="mt-5 space-y-1.5">
					<label htmlFor={`${id}-exclude`} className="text-[12px] font-medium text-foreground">
						{props.labels.exclude}
					</label>
					<textarea
						id={`${id}-exclude`}
						rows={5}
						value={props.exclude}
						onChange={(event) => props.onExcludeChange(event.target.value)}
						aria-describedby={`${id}-hint`}
						className="w-full resize-y rounded-xl border border-input bg-muted/40 px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring dark:bg-card"
					/>
					<p id={`${id}-hint`} className="text-[11px] leading-relaxed text-muted-foreground">
						{props.labels.excludeHint}
					</p>
				</div>
				{props.error ? (
					<p role="alert" className="mt-3 text-[12px] text-destructive">
						{props.error}
					</p>
				) : null}
				<div className="mt-5 flex items-center justify-between gap-2">
					<Button
						variant="ghost"
						size="sm"
						onClick={props.onReset}
						className="px-2 text-muted-foreground hover:text-foreground"
					>
						{props.labels.reset}
					</Button>
					<Button variant="outline" size="sm" onClick={props.onSaveExclude}>
						{props.labels.save}
					</Button>
				</div>
			</StageDialogContent>
		</Dialog.Root>
	);
}
