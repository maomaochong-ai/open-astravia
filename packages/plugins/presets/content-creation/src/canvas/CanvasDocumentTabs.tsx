import { useTranslation } from "@astravia-org/plugin-sdk";
import type { ContentCanvasInfo } from "../project/repository";

export interface CanvasDocumentTabsProps {
	canvases: readonly ContentCanvasInfo[];
	activeCanvasId: string;
	activeNodeCount?: number;
	onSelect: (canvasId: string) => void;
	onRequestClose: (canvas: { id: string; name: string; nodeCount: number }) => void;
}

/** Open canvas tabs at the top of the panel; each tab carries a close button when >1 canvas exists. */
export function CanvasDocumentTabs({
	canvases,
	activeCanvasId,
	activeNodeCount,
	onSelect,
	onRequestClose,
}: CanvasDocumentTabsProps) {
	const { t } = useTranslation();
	const closable = canvases.length > 1;
	return (
		<>
			{canvases.map((canvas, index) => {
				const active = canvas.id === activeCanvasId;
				const name =
					index === 0 && canvas.id === "default"
						? t("canvas.tabs.defaultName")
						: canvas.name.trim() || t("canvas.tabs.newName", { index: index + 1 });
				const nodeCount = active
					? (activeNodeCount ?? canvas.nodeCount ?? 0)
					: (canvas.nodeCount ?? 0);
				return (
					<div
						key={`canvas:${canvas.id}`}
						role="tab"
						tabIndex={0}
						aria-selected={active}
						className={`otv-tab-pill${active ? " active" : ""}`}
						data-testid={`canvas-doc-tab-${canvas.id}`}
						title={name}
						onClick={() => {
							if (!active) onSelect(canvas.id);
						}}
						onKeyDown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								if (!active) onSelect(canvas.id);
							}
						}}
					>
						<span className="icon-[lucide--frame] block size-3 shrink-0" aria-hidden="true" />
						<span className="otv-tab-label">{name}</span>
						{closable ? (
							<button
								type="button"
								className="otv-tab-close"
								title={t("canvas.tabs.delete")}
								aria-label={`${t("canvas.tabs.delete")} · ${name}`}
								data-testid={`canvas-doc-tab-close-${canvas.id}`}
								onClick={(event) => {
									event.stopPropagation();
									onRequestClose({ id: canvas.id, name, nodeCount });
								}}
							>
								<span className="icon-[lucide--x] block size-3" aria-hidden="true" />
							</button>
						) : null}
					</div>
				);
			})}
		</>
	);
}
