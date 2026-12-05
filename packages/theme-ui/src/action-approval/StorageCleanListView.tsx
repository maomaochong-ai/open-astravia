import type { JSX } from "react";
import { cn } from "./cn";

export interface StorageCleanListItemView {
	readonly id: string;
	readonly title: string;
	readonly path: string;
	readonly size: string;
	readonly reason: string;
	/** 清理之后怎么恢复，由宿主给出。 */
	readonly restore: string;
	readonly checked: boolean;
	readonly disabled: boolean;
}

export interface StorageCleanListViewProps {
	readonly items: readonly StorageCleanListItemView[];
	readonly summary: string;
	readonly onToggle: (id: string, checked: boolean) => void;
}

export function StorageCleanListView({ items, summary, onToggle }: StorageCleanListViewProps): JSX.Element {
	return (
		<div className="space-y-2">
			<ul className="max-h-[320px] overflow-y-auto rounded-lg border border-border/50 bg-background/50">
				{items.map((item, index) => (
					<li key={item.id} className={cn(index > 0 && "border-t border-border/40")}>
						<label className={cn("flex items-start gap-3 p-3", item.disabled ? "opacity-50" : "cursor-pointer")}>
							<input
								type="checkbox"
								className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
								checked={item.checked}
								disabled={item.disabled}
								onChange={(event) => onToggle(item.id, event.target.checked)}
							/>
							<span className="min-w-0 flex-1">
								<span className="flex justify-between gap-3 text-[12px] font-medium text-foreground">
									<span>{item.title}</span>
									<span className="shrink-0 tabular-nums">{item.size}</span>
								</span>
								<span className="mt-0.5 block break-all font-mono text-[10px] text-muted-foreground">{item.path}</span>
								<span className="mt-1 block text-[11px] text-foreground">{item.reason}</span>
								<span className="mt-0.5 block text-[11px] text-muted-foreground">{item.restore}</span>
							</span>
						</label>
					</li>
				))}
			</ul>
			<p className="text-[11px] text-muted-foreground">{summary}</p>
		</div>
	);
}
