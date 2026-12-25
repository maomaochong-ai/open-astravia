import { useTranslation } from "@astravia-org/plugin-sdk";
import { Fragment, type ReactNode } from "react";
import {
	RiBoxLine,
	RiCircleHelpLine,
	RiImagesLine,
	RiKeyboardLine,
	RiLayoutGridLine,
	RiListTreeLine,
	RiSettingsLine,
	RiShapesLine,
	RiSquarePlusLine,
} from "../interactive/ig-icons";

export type CanvasDrawerKind = "nodes" | "materials" | "assets" | "add" | "all";

export interface LeftToolRailProps {
	activeDrawer: CanvasDrawerKind | null;
	onToggle: (kind: CanvasDrawerKind) => void;
	onAddStage3D: () => void;
	onOpenSettings?: () => void;
	onOpenShortcuts?: () => void;
	onOpenHelp?: () => void;
}

export function LeftToolRail({ activeDrawer, onToggle, onAddStage3D, onOpenSettings, onOpenShortcuts, onOpenHelp }: LeftToolRailProps) {
	const { t } = useTranslation();
	const items: readonly { id: CanvasDrawerKind; labelKey: string; icon: ReactNode }[] = [
		{ id: "nodes", labelKey: "canvas.rail.nodes", icon: <RiListTreeLine size={16} /> },
		{ id: "materials", labelKey: "canvas.rail.materialSquare", icon: <RiShapesLine size={16} /> },
		{ id: "assets", labelKey: "canvas.rail.assets", icon: <RiImagesLine size={16} /> },
		{ id: "add", labelKey: "canvas.rail.addNode", icon: <RiSquarePlusLine size={16} /> },
		{ id: "all", labelKey: "canvas.rail.all", icon: <RiLayoutGridLine size={16} /> },
	];

	return (
		<nav className="otv-rail" aria-label={t("canvas.rail.label")} data-testid="canvas-rail">
			<div className="otv-rail-group">
				{items.map((item) => {
					const active = activeDrawer === item.id;
					return (
						<Fragment key={item.id}>
							{item.id === "add" ? (
								<div className="otv-rail-sep" role="separator" aria-orientation="horizontal" />
							) : null}
							<button
								type="button"
								className={`otv-rail-btn${active ? " active" : ""}`}
								title={t(item.labelKey)}
								aria-label={t(item.labelKey)}
								aria-pressed={active}
								data-testid={`rail-btn-${item.id}`}
								onClick={() => onToggle(item.id)}
							>
								{item.icon}
								<span>{t(item.labelKey)}</span>
							</button>
						</Fragment>
					);
				})}
				<button
					type="button"
					className="otv-rail-btn"
					title={t("canvas.rail.studio3d")}
					aria-label={t("canvas.rail.studio3d")}
					data-testid="rail-btn-stage3d"
					onClick={onAddStage3D}
				>
					<RiBoxLine size={16} />
					<span>{t("canvas.rail.studio3d")}</span>
				</button>
			</div>
			<div className="otv-rail-group otv-rail-group-bottom">
				{onOpenSettings ? (
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.rail.settings")}
						aria-label={t("canvas.rail.settings")}
						data-testid="rail-btn-settings"
						onClick={onOpenSettings}
					>
						<RiSettingsLine size={16} />
					</button>
				) : null}
				{onOpenShortcuts ? (
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.rail.shortcuts")}
						aria-label={t("canvas.rail.shortcuts")}
						data-testid="rail-btn-shortcuts"
						onClick={onOpenShortcuts}
					>
						<RiKeyboardLine size={16} />
					</button>
				) : null}
				{onOpenHelp ? (
					<button
						type="button"
						className="otv-rail-icon-btn"
						title={t("canvas.rail.help")}
						aria-label={t("canvas.rail.help")}
						data-testid="rail-btn-help"
						onClick={onOpenHelp}
					>
						<RiCircleHelpLine size={16} />
					</button>
				) : null}
			</div>
		</nav>
	);
}
