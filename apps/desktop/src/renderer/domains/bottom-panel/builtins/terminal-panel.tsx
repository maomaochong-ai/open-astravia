import { type JSX, lazy, Suspense } from "react";
import type { BottomPanelBuiltin } from "./types";

const LazyTerminalSurface = lazy(() =>
	import("../terminal/TerminalSurface").then((module) => ({ default: module.TerminalSurface })),
);

function TerminalSurfaceLazy(): JSX.Element {
	return (
		<Suspense fallback={null}>
			<LazyTerminalSurface />
		</Suspense>
	);
}

export const TERMINAL_PANEL_ID = "terminal";

export const terminalPanelBuiltin: BottomPanelBuiltin = {
	id: TERMINAL_PANEL_ID,
	order: 0,
	icon: "icon-[solar--command-linear]",
	labelKey: "bottomPanel.terminal.title",
	// 不设 maxInstances：同时开几个终端是最常见的用法（一个跑 dev server、一个敲命令）。
	requiresLocalPty: true,
	component: TerminalSurfaceLazy,
};
