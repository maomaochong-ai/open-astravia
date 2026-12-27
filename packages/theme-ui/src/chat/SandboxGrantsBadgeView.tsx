import { Button } from "@astravia-org/ui/button";
import { Popover, PopoverBubbleContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { Dialog } from "radix-ui";
import { type JSX, useState } from "react";
import { StageDialogContent } from "../shared/StageDialogContent";

export interface SandboxGrantViewItem {
	id: string;
	capabilityLabel: string;
	toolName: string;
	grantRoot: string;
	firstTarget: string;
	relativeTime: string;
	absoluteTime: string;
}

export interface SandboxGrantsBadgeViewLabels {
	tooltip: string;
	title: string;
	revokeAll: string;
	revoke: string;
	close: string;
	scope: string;
	firstTarget: string;
	grantedAt: string;
	stageDescription: string;
}

export interface SandboxGrantsBadgeViewProps {
	count: number;
	open: boolean;
	grants: readonly SandboxGrantViewItem[];
	labels: SandboxGrantsBadgeViewLabels;
	onOpenChange: (open: boolean) => void;
	onRevokeAll: () => void;
	onRevoke: (grantId: string) => void;
}

/**
 * Sandbox grants badge + dropdown panel. Host pre-resolves labels and relative times.
 * 弹层用与 `Tooltip` 同一套外观的点击气泡（`PopoverBubbleContent`），底色不透明度 0.9，
 * 压在会话内容上时仍然读得清。点一条授权弹出舞台看完整详情。
 */
export function SandboxGrantsBadgeView({
	count,
	open,
	grants,
	labels,
	onOpenChange,
	onRevokeAll,
	onRevoke,
}: SandboxGrantsBadgeViewProps): JSX.Element {
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const selected = selectedId === null ? null : (grants.find((grant) => grant.id === selectedId) ?? null);

	return (
		<>
			<Popover open={open} onOpenChange={onOpenChange}>
				<PopoverTrigger asChild>
					<button
						type="button"
						title={labels.tooltip}
						className={`flex h-8 items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 text-[11px] font-medium text-amber-600 transition-colors hover:bg-amber-500/20 dark:text-amber-400 ${
							open ? "ring-1 ring-amber-500/40" : ""
						}`}
					>
						<span className="icon-[solar--shield-keyhole-minimalistic-linear] h-3.5 w-3.5" />
						<span>{count}</span>
					</button>
				</PopoverTrigger>
				<PopoverBubbleContent
					surfaceOpacity={0.9}
					side="bottom"
					align="end"
					sideOffset={8}
					className="w-[min(22.5rem,calc(100vw-2rem))]"
				>
					<div className="relative z-10 p-2">
						<div className="flex items-center justify-between px-1 pb-1.5">
							<div className="text-[12px] font-medium text-foreground">{labels.title}</div>
							<button
								type="button"
								onClick={onRevokeAll}
								className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
							>
								{labels.revokeAll}
							</button>
						</div>
						<div className="max-h-[320px] space-y-1 overflow-auto">
							{grants.map((grant) => (
								<div
									key={grant.id}
									className="flex items-start gap-2 rounded-md px-2 py-1.5 text-[11px] hover:bg-muted/50"
								>
									<button
										type="button"
										onClick={() => {
											onOpenChange(false);
											setSelectedId(grant.id);
										}}
										className="min-w-0 flex-1 cursor-pointer text-left"
									>
										<span className="flex items-center gap-1.5">
											<span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
												{grant.toolName}·{grant.capabilityLabel}
											</span>
											<span title={grant.absoluteTime} className="text-[10px] text-muted-foreground/70">
												{grant.relativeTime}
											</span>
										</span>
										<span className="mt-0.5 block truncate font-mono text-[11px] text-foreground">
											{grant.grantRoot}
										</span>
									</button>
									<button
										type="button"
										onClick={() => onRevoke(grant.id)}
										className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
									>
										{labels.revoke}
									</button>
								</div>
							))}
						</div>
					</div>
				</PopoverBubbleContent>
			</Popover>
			<Dialog.Root
				open={selected !== null}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) setSelectedId(null);
				}}
			>
				{selected ? (
					<StageDialogContent
						closeLabel={labels.close}
						onOpenAutoFocus={(event) => event.preventDefault()}
						artwork={
							<div className="flex max-h-[calc(100vh-112px)] w-[min(680px,calc(100vw-64px))] flex-col gap-5">
								<section className="grid min-w-0 shrink-0 gap-1.5">
									<div className="text-[11px] font-medium text-muted-foreground">{labels.scope}</div>
									<div className="rounded-md bg-muted/40 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed break-all text-foreground">
										{selected.grantRoot}
									</div>
								</section>
								<section className="grid min-w-0 shrink-0 gap-1.5">
									<div className="text-[11px] font-medium text-muted-foreground">{labels.firstTarget}</div>
									<div className="max-h-[240px] overflow-auto rounded-md bg-muted/40 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-foreground">
										{selected.firstTarget}
									</div>
								</section>
							</div>
						}
					>
						<Dialog.Title className="flex flex-wrap items-center gap-2 text-[20px] font-semibold text-foreground">
							<span className="min-w-0 break-all">
								{selected.toolName}·{selected.capabilityLabel}
							</span>
						</Dialog.Title>
						<Dialog.Description className="mt-2 break-words text-[13px] leading-relaxed text-muted-foreground">
							{labels.stageDescription}
						</Dialog.Description>
						<dl className="mt-6 flex flex-col gap-2.5 text-[12px]">
							<div className="flex items-baseline justify-between gap-3">
								<dt className="shrink-0 text-muted-foreground">{labels.grantedAt}</dt>
								<dd className="min-w-0 truncate font-medium tabular-nums text-foreground" title={selected.relativeTime}>
									{selected.absoluteTime}
								</dd>
							</div>
						</dl>
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={() => {
								onRevoke(selected.id);
								setSelectedId(null);
							}}
							className="mt-6 w-full justify-center gap-1.5"
						>
							<span className="icon-[solar--trash-bin-minimalistic-linear] h-3.5 w-3.5" />
							<span>{labels.revoke}</span>
						</Button>
					</StageDialogContent>
				) : null}
			</Dialog.Root>
		</>
	);
}
