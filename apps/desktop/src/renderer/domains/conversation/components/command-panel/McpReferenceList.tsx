import { motion } from "motion/react";
import type { ReactNode } from "react";
import type { CommandPanelMcpModel, CommandPanelMcpServerRow } from "./types";

function PanelRow({
	index,
	active,
	title,
	onHover,
	onSelect,
	children,
}: {
	index: number;
	active: boolean;
	title?: string;
	onHover: (index: number) => void;
	onSelect: () => void;
	children: ReactNode;
}): JSX.Element {
	return (
		<button
			type="button"
			data-index={index}
			title={title}
			onMouseEnter={() => onHover(index)}
			onClick={onSelect}
			className="relative flex h-8 w-full items-center gap-2 px-4 text-left transition-colors"
			style={{ background: active ? "color-mix(in srgb, var(--primary) 9%, transparent)" : "transparent" }}
		>
			{active && (
				<motion.span
					layoutId="command-panel-active-marker"
					className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary"
					transition={{ type: "spring", stiffness: 500, damping: 32 }}
				/>
			)}
			{children}
		</button>
	);
}

function ServerIcon({ iconUrl }: { iconUrl?: string }): JSX.Element {
	return (
		<span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded border border-border/40 bg-accent/50 text-foreground">
			{iconUrl ? (
				<img src={iconUrl} alt="" className="h-3.5 w-3.5 object-contain" draggable={false} />
			) : (
				<span className="icon-[solar--plug-circle-linear] h-3 w-3" />
			)}
		</span>
	);
}

function ServerLabel({ server }: { server: CommandPanelMcpServerRow }): JSX.Element {
	return (
		<>
			<ServerIcon iconUrl={server.iconUrl} />
			<span className="shrink-0 truncate text-[12.5px] font-medium text-foreground">{server.label}</span>
			{server.tag ? (
				<span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-[9px] font-medium text-muted-foreground/60">
					{server.tag}
				</span>
			) : null}
		</>
	);
}

/** 斜杠面板里的 MCP：顶层是服务列表，下钻后是「服务本身 + 它的工具」。 */
export function McpReferenceList({
	model,
	activeIndex,
	onHover,
}: {
	model: CommandPanelMcpModel;
	activeIndex: number;
	onHover: (index: number) => void;
}): JSX.Element | null {
	if (model.kind === "list") {
		if (model.servers.length === 0) return null;
		return (
			<div className="py-1">
				<div className="px-4 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/50">
					{model.title}
				</div>
				{model.servers.map((server, position) => {
					const index = model.indexOffset + position;
					return (
						<PanelRow
							key={server.id}
							index={index}
							active={index === activeIndex}
							title={server.id}
							onHover={onHover}
							onSelect={server.onSelect}
						>
							<ServerLabel server={server} />
							<span className="min-w-0 flex-1" />
							{server.drillable ? (
								<span className="icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
							) : null}
						</PanelRow>
					);
				})}
			</div>
		);
	}

	const { server, tools } = model;
	return (
		<div className="py-1">
			<div className="flex items-center gap-2 px-4 pb-1 pt-1 text-[10px] text-muted-foreground/50">
				<span className="min-w-0 truncate font-medium uppercase tracking-wider">{server.label}</span>
				<span className="ml-auto shrink-0">{model.backHint}</span>
			</div>
			<PanelRow index={0} active={activeIndex === 0} title={server.id} onHover={onHover} onSelect={server.onSelect}>
				<ServerLabel server={server} />
				<span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground/50">
					{model.serverHint}
				</span>
			</PanelRow>
			{tools.status === "ready" ? (
				tools.rows.length > 0 ? (
					tools.rows.map((tool, position) => (
						<PanelRow
							key={tool.id}
							index={position + 1}
							active={position + 1 === activeIndex}
							title={tool.description || tool.label}
							onHover={onHover}
							onSelect={tool.onSelect}
						>
							<span className="flex h-5 w-5 shrink-0 items-center justify-center text-muted-foreground/60">
								<span className="icon-[solar--settings-minimalistic-linear] h-3 w-3" />
							</span>
							<span className="shrink-0 truncate font-mono text-[12px] text-foreground">{tool.label}</span>
							{tool.description ? (
								<span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground/50">
									{tool.description}
								</span>
							) : null}
						</PanelRow>
					))
				) : (
					<div className="px-4 py-2 text-[11px] text-muted-foreground/50">{tools.emptyMessage}</div>
				)
			) : (
				<div
					role={tools.status === "error" ? "alert" : undefined}
					className={[
						"px-4 py-2 text-[11px]",
						tools.status === "error" ? "text-destructive/80" : "text-muted-foreground/50",
					].join(" ")}
				>
					{tools.message}
				</div>
			)}
		</div>
	);
}
