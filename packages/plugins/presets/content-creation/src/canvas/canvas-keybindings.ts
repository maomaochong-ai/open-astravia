export interface ContentCanvasKeybindings {
	selectAll: string;
	deleteSelection: string;
	deleteSelectionAlternative: string;
	undo: string;
	redo: string;
	redoAlternative: string;
	fitView: string;
	zoomReset: string;
	zoomIn: string;
	zoomOut: string;
	selectTool: string;
	panTool: string;
	autoLayout: string;
	duplicateSelection: string;
	copySelection: string;
	pasteSelection: string;
}

export const DEFAULT_CONTENT_CANVAS_KEYBINDINGS: Readonly<ContentCanvasKeybindings> = {
	selectAll: "mod+a",
	deleteSelection: "delete",
	deleteSelectionAlternative: "backspace",
	undo: "mod+z",
	redo: "mod+shift+z",
	redoAlternative: "mod+y",
	fitView: "mod+0",
	zoomReset: "mod+1",
	zoomIn: "mod+=",
	zoomOut: "mod+-",
	selectTool: "v",
	panTool: "h",
	autoLayout: "shift+l",
	duplicateSelection: "mod+d",
	copySelection: "mod+c",
	pasteSelection: "mod+v",
};
