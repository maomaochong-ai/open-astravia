import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { getPluginPortalTarget } from "./plugin-portal";

/** Renders floating modal/dialog layers at the viewport top layer with plugin scope styles intact. */
export function PluginPortal({ children }: { children: ReactNode }) {
	const target = getPluginPortalTarget();
	return target ? createPortal(children, target) : <>{children}</>;
}
