import { createContext, useContext, type ReactNode } from "react";

const ContentCanvasSelectionContext = createContext(0);

interface ContentCanvasSelectionProviderProps {
	count: number;
	children: ReactNode;
}

export function ContentCanvasSelectionProvider({ count, children }: ContentCanvasSelectionProviderProps) {
	// Nodes only distinguish 0 / 1 / multi-select; collapse 3→5 selection changes to avoid re-rendering every node.
	const modeCount = count > 1 ? 2 : count;
	return <ContentCanvasSelectionContext.Provider value={modeCount}>{children}</ContentCanvasSelectionContext.Provider>;
}

/** Returns the selection mode count: 0 (none), 1 (single) or 2 (multi-select). */
export function useContentCanvasSelectionCount(): number {
	return useContext(ContentCanvasSelectionContext);
}
