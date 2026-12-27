import { createContext, useContext, type ReactNode } from "react";
import type { ContentNodeKind } from "../project/types";

export interface ContentCanvasConnectOrigin {
	nodeId: string;
	nodeKind: ContentNodeKind;
	handleType: "source" | "target";
}

export interface ContentCanvasPendingConnects {
	/** Pending quick-add drag started from an output (downstream). */
	downstreamNodeId?: string;
	/** Pending quick-add drag started from an input handle. */
	pendingSourceNodeId?: string;
}

const EMPTY_PENDING: ContentCanvasPendingConnects = {};
const ContentCanvasConnectingContext = createContext(false);
const ContentCanvasConnectOriginContext = createContext<ContentCanvasConnectOrigin | null>(null);
const ContentCanvasPendingConnectsContext = createContext<ContentCanvasPendingConnects>(EMPTY_PENDING);

export function ContentCanvasConnectingProvider({
	connecting,
	origin,
	pending,
	children,
}: {
	connecting: boolean;
	origin?: ContentCanvasConnectOrigin | null;
	pending?: ContentCanvasPendingConnects;
	children: ReactNode;
}) {
	return (
		<ContentCanvasConnectingContext.Provider value={connecting}>
			<ContentCanvasConnectOriginContext.Provider value={origin ?? null}>
				<ContentCanvasPendingConnectsContext.Provider value={pending ?? EMPTY_PENDING}>
					{children}
				</ContentCanvasPendingConnectsContext.Provider>
			</ContentCanvasConnectOriginContext.Provider>
		</ContentCanvasConnectingContext.Provider>
	);
}

export function useContentCanvasConnecting(): boolean {
	return useContext(ContentCanvasConnectingContext);
}

export function useContentCanvasConnectOrigin(): ContentCanvasConnectOrigin | null {
	return useContext(ContentCanvasConnectOriginContext);
}

export function useContentCanvasPendingConnects(): ContentCanvasPendingConnects {
	return useContext(ContentCanvasPendingConnectsContext);
}
