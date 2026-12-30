import { cn } from "@astravia-org/ui";
import type { JSX, ReactNode } from "react";
import type { AbilityShowcaseCanvas } from "@shared/lib/api";

/** 演示图的底：一块平铺中性色，窗口与气泡靠明暗和它分开。 */
export function ShowcaseStage({ children }: { children: ReactNode }): JSX.Element {
	return <div className="overflow-hidden rounded-xl bg-foreground/[0.04]">{children}</div>;
}

function TrafficLights(): JSX.Element {
	return (
		<div className="flex items-center gap-1">
			<span className="h-1.5 w-1.5 rounded-full bg-foreground/25" />
			<span className="h-1.5 w-1.5 rounded-full bg-foreground/18" />
			<span className="h-1.5 w-1.5 rounded-full bg-foreground/12" />
		</div>
	);
}

function AppWindow({
	title,
	children,
	className,
	bodyClassName,
	header,
}: {
	title?: string;
	children: ReactNode;
	className?: string;
	bodyClassName?: string;
	header?: ReactNode;
}): JSX.Element {
	return (
		<div
			className={cn(
				"flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-background/70",
				className,
			)}
		>
			<div className="flex items-center gap-1.5 px-2.5 py-1.5">
				<TrafficLights />
				{header ??
					(title ? (
						<span className="ml-1 min-w-0 truncate text-[10px] text-muted-foreground">{title}</span>
					) : (
						<div className="ml-1.5 h-1.5 w-14 rounded-full bg-foreground/10" />
					))}
			</div>
			<div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
		</div>
	);
}

function DesignCanvas({ title }: { title?: string }): JSX.Element {
	return (
		<div className="relative flex h-full min-h-0 overflow-hidden rounded-xl bg-foreground/[0.03]">
			<div className="relative m-auto w-[78%]">
				<div className="relative rounded-lg bg-background/70 p-2">
					<div className="absolute -left-1 -top-1 h-1.5 w-1.5 rounded-[1px] bg-primary" />
					<div className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-[1px] bg-primary" />
					<div className="absolute -bottom-1 -left-1 h-1.5 w-1.5 rounded-[1px] bg-primary" />
					<div className="absolute -bottom-1 -right-1 h-1.5 w-1.5 rounded-[1px] bg-primary" />
					<div className="mb-1.5 h-3.5 w-fit rounded-full bg-foreground/10 px-2 text-[10px] leading-[14px] text-muted-foreground">
						{title || "Frame"}
					</div>
					<div className="relative h-12 rounded-md bg-primary/40">
						<div className="absolute bottom-2 left-2 h-1.5 w-16 rounded-full bg-background" />
					</div>
					<div className="mt-1.5 flex gap-1.5">
						<div className="h-7 flex-1 rounded-md bg-foreground/7" />
						<div className="h-7 w-10 rounded-md bg-foreground/5" />
					</div>
				</div>
			</div>
		</div>
	);
}

function CodeCanvas({ title }: { title?: string }): JSX.Element {
	const lines = [
		{ w: "w-[58%]", c: "bg-primary/50" },
		{ w: "w-[84%]", c: "bg-foreground/14" },
		{ w: "w-[46%]", c: "bg-primary/25" },
		{ w: "w-[72%]", c: "bg-primary/40" },
		{ w: "w-[63%]", c: "bg-foreground/12" },
		{ w: "w-[38%]", c: "bg-foreground/10" },
	];
	return (
		<AppWindow
			header={
				<div className="ml-1.5 flex min-w-0 items-center gap-1">
					<div className="rounded-md bg-foreground/[0.07] px-2 py-0.5 text-[10px] text-foreground">
						{title || "main.ts"}
					</div>
					<div className="rounded-md px-2 py-0.5 text-[10px] text-muted-foreground/70">lib.ts</div>
				</div>
			}
			bodyClassName="flex min-h-0 flex-col"
		>
			<div className="flex min-h-0 flex-1 gap-2 px-2 py-2">
				<div className="flex w-3 shrink-0 flex-col gap-[5px] pt-px text-right font-mono text-[10px] leading-none text-muted-foreground/50">
					{lines.map((_, index) => (
						<span key={`line-${index + 1}`}>{index + 1}</span>
					))}
				</div>
				<div className="flex min-w-0 flex-1 flex-col gap-[5px]">
					{lines.map((line, index) => (
						<div key={line.w} className="relative h-[8px]">
							{index === 3 ? <span className="absolute -inset-x-1.5 -inset-y-1 rounded bg-primary/12" /> : null}
							<div className={cn("relative h-1.5 rounded-full", line.w, line.c)} />
						</div>
					))}
				</div>
			</div>
			<div className="flex items-center gap-2 px-2.5 py-1">
				<span className="h-1.5 w-8 rounded-full bg-primary/40" />
				<span className="h-1.5 w-10 rounded-full bg-foreground/12" />
				<span className="ml-auto h-1.5 w-6 rounded-full bg-foreground/10" />
			</div>
		</AppWindow>
	);
}

function DocsCanvas({ title }: { title?: string }): JSX.Element {
	return (
		<div className="flex h-full min-h-0 justify-center overflow-hidden rounded-xl bg-foreground/[0.04] pt-3">
			<div className="mx-3 h-fit w-full rounded-lg bg-background/70 px-3 py-2.5">
				<div className="h-2.5 w-1/2 rounded-full bg-foreground/35" />
				{title ? <div className="mt-1 truncate text-[10px] text-muted-foreground">{title}</div> : null}
				<div className="mt-2 space-y-1.5">
					<div className="h-1.5 w-full rounded-full bg-foreground/12" />
					<div className="h-1.5 w-[92%] rounded-full bg-foreground/10" />
					<div className="h-1.5 w-[74%] rounded-full bg-foreground/8" />
				</div>
				<div className="mt-2.5 rounded-md bg-primary/8 px-2 py-1.5">
					<div className="flex items-center gap-1.5">
						<span className="h-2 w-2 rounded-sm bg-primary/70" />
						<div className="h-1.5 w-2/3 rounded-full bg-foreground/16" />
					</div>
					<div className="mt-1.5 flex items-center gap-1.5">
						<span className="h-2 w-2 rounded-sm bg-foreground/15" />
						<div className="h-1.5 w-1/2 rounded-full bg-foreground/10" />
					</div>
				</div>
			</div>
		</div>
	);
}

function GenericCanvas(): JSX.Element {
	return (
		<AppWindow
			header={
				<div className="ml-auto flex items-center gap-1.5">
					<span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
					<div className="h-1.5 w-8 rounded-full bg-foreground/12" />
				</div>
			}
		>
			<div className="flex h-full flex-col gap-2 p-2">
				<div className="grid grid-cols-2 gap-2">
					<div className="rounded-lg bg-foreground/[0.04] p-2">
						<div className="h-1.5 w-8 rounded-full bg-foreground/20" />
						<div className="mt-1.5 h-2.5 w-12 rounded-full bg-primary/55" />
					</div>
					<div className="rounded-lg bg-foreground/[0.04] p-2">
						<div className="h-1.5 w-10 rounded-full bg-foreground/20" />
						<div className="mt-1.5 h-2.5 w-9 rounded-full bg-primary/30" />
					</div>
				</div>
				<div className="relative min-h-[58px] flex-1 overflow-hidden rounded-lg bg-foreground/[0.04]">
					<svg viewBox="0 0 120 48" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
						<title>trend</title>
						<g className="text-primary">
							<path d="M0 38 L20 30 L40 34 L60 18 L80 24 L100 10 L120 16 L120 48 L0 48 Z" fill="currentColor" fillOpacity="0.15" />
							<path
								d="M0 38 L20 30 L40 34 L60 18 L80 24 L100 10 L120 16"
								fill="none"
								stroke="currentColor"
								strokeOpacity="0.8"
								strokeWidth="1.5"
								strokeLinejoin="round"
							/>
						</g>
					</svg>
				</div>
			</div>
		</AppWindow>
	);
}

function BrowserCanvas({ title }: { title?: string }): JSX.Element {
	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-background/70">
			<div className="flex items-center gap-1 px-2.5 pt-1.5">
				<TrafficLights />
				<div className="ml-1 flex min-w-0 flex-1 items-center gap-0.5">
					<div className="rounded-md bg-foreground/[0.07] px-2.5 py-1 text-[10px] text-foreground">
						{title || "Tab"}
					</div>
					<div className="rounded-md px-2 py-1 text-[10px] text-muted-foreground/60">
						<span className="inline-block h-1 w-6 rounded-full bg-foreground/15" />
					</div>
					<span className="ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-sm text-[10px] text-muted-foreground/50">
						+
					</span>
				</div>
			</div>
			<div className="px-2 py-1.5">
				<div className="flex items-center gap-1.5 rounded-full bg-foreground/[0.05] px-2 py-1">
					<span className="h-2 w-2 shrink-0 rounded-full bg-foreground/15" />
					<div className="h-1.5 flex-1 rounded-full bg-foreground/12" />
					<div className="h-1.5 w-8 rounded-full bg-foreground/8" />
				</div>
			</div>
			<div className="flex flex-1 flex-col gap-1.5 p-2">
				<div className="h-5 rounded-md bg-foreground/[0.05]" />
				<div className="flex items-center gap-2 rounded-md px-1 py-1">
					<span className="h-4 w-4 rounded bg-primary/25" />
					<div className="h-1.5 flex-1 rounded-full bg-foreground/14" />
					<div className="h-1.5 w-8 rounded-full bg-foreground/8" />
				</div>
				<div className="flex items-center gap-2 rounded-md bg-primary/8 px-1 py-1">
					<span className="h-4 w-4 rounded bg-primary/40" />
					<div className="h-1.5 flex-1 rounded-full bg-foreground/16" />
					<div className="h-1.5 w-6 rounded-full bg-primary/35" />
				</div>
				<div className="flex items-center gap-2 rounded-md px-1 py-1">
					<span className="h-4 w-4 rounded bg-foreground/10" />
					<div className="h-1.5 w-2/3 rounded-full bg-foreground/12" />
				</div>
			</div>
		</div>
	);
}

function TerminalCanvas(): JSX.Element {
	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-background/70">
			<div className="flex items-center gap-1.5 px-2.5 py-1.5">
				<span className="h-1.5 w-1.5 rounded-full bg-foreground/25" />
				<span className="h-1.5 w-1.5 rounded-full bg-foreground/18" />
				<span className="h-1.5 w-1.5 rounded-full bg-foreground/12" />
				<div className="ml-1.5 h-1.5 w-12 rounded-full bg-foreground/10" />
			</div>
			<div className="flex flex-1 flex-col gap-1.5 px-3 py-2.5 font-mono">
				<div className="flex items-center gap-1.5">
					<span className="text-[10px] text-emerald-400">$</span>
					<div className="h-1.5 w-2/5 rounded-full bg-foreground/30" />
					<span className="h-3 w-px bg-emerald-400/80" />
				</div>
				<div className="h-1.5 w-3/4 rounded-full bg-foreground/18" />
				<div className="h-1.5 w-1/2 rounded-full bg-foreground/12" />
				<div className="mt-1 flex items-center gap-1.5">
					<span className="h-2 w-2 rounded-full bg-emerald-400" />
					<div className="h-1.5 w-2/5 rounded-full bg-emerald-500/15" />
				</div>
				<div className="mt-auto flex items-center gap-1.5">
					<span className="text-[10px] text-emerald-400">$</span>
					<span className="h-3 w-px bg-emerald-400/80" />
				</div>
			</div>
		</div>
	);
}

function BoardCanvas(): JSX.Element {
	const columns = [
		{ header: "bg-foreground/20", cards: ["h-8", "h-6"] },
		{ header: "bg-primary/55", cards: ["h-10", "h-7", "h-6"] },
		{ header: "bg-emerald-500/15", cards: ["h-7"] },
	];
	return (
		<div className="grid h-full min-h-0 grid-cols-3 gap-1.5 overflow-hidden rounded-xl bg-foreground/[0.03] p-2">
			{columns.map((column) => (
				<div key={column.header} className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-background/70 p-1.5">
					<div className={cn("h-1.5 w-8 rounded-full", column.header)} />
					{column.cards.map((height) => (
						<div key={height} className={cn("rounded-md bg-foreground/[0.05]", height)}>
							<div className="p-1.5">
								<div className="h-1 w-3/4 rounded-full bg-foreground/18" />
								<div className="mt-1 h-1 w-1/2 rounded-full bg-foreground/10" />
							</div>
						</div>
					))}
				</div>
			))}
		</div>
	);
}

export function CanvasByMotif({ motif, title }: { motif: AbilityShowcaseCanvas; title?: string }): JSX.Element {
	let canvas: JSX.Element;
	switch (motif) {
		case "design":
			canvas = <DesignCanvas title={title} />;
			break;
		case "code":
			canvas = <CodeCanvas title={title} />;
			break;
		case "docs":
			canvas = <DocsCanvas title={title} />;
			break;
		case "browser":
			canvas = <BrowserCanvas title={title} />;
			break;
		case "terminal":
			canvas = <TerminalCanvas />;
			break;
		case "board":
			canvas = <BoardCanvas />;
			break;
		default:
			canvas = <GenericCanvas />;
	}
	return <div className="h-full min-h-0">{canvas}</div>;
}
