import type { MessageSelectionContextMenuViewProps } from "@astravia-org/theme-ui/chat";
import { focusInputRequestAtom, inputValueAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { type MouseEvent, type RefObject, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const CONTEXT_MENU_WIDTH = 180;
const CONTEXT_MENU_HEIGHT = 120;
const CONTEXT_MENU_VIEWPORT_GAP = 8;

interface MessageSelectionMenuState {
	entryId?: string;
	origin?: HTMLElement;
	selectedText: string;
	x: number;
	y: number;
}

function clampPosition(clientX: number, clientY: number): { x: number; y: number } {
	return {
		x: Math.max(
			CONTEXT_MENU_VIEWPORT_GAP,
			Math.min(clientX, window.innerWidth - CONTEXT_MENU_WIDTH - CONTEXT_MENU_VIEWPORT_GAP),
		),
		y: Math.max(
			CONTEXT_MENU_VIEWPORT_GAP,
			Math.min(clientY, window.innerHeight - CONTEXT_MENU_HEIGHT - CONTEXT_MENU_VIEWPORT_GAP),
		),
	};
}

function readSelectedTextInContainer(container: HTMLElement | null): string {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
	const text = selection.toString();
	if (!text) return "";
	const anchor = selection.anchorNode;
	if (!container || !anchor || !container.contains(anchor)) return "";
	return text;
}

export interface MessageSelectionContextMenuModel {
	selection: MessageSelectionMenuState | null;
	close: () => void;
	containerRef: RefObject<HTMLDivElement | null>;
	contextMenu: MessageSelectionContextMenuViewProps | null;
	onContextMenuCapture: (event: MouseEvent<HTMLDivElement>) => void;
}

/**
 * Selection-based right-click menu for the message list.
 * Only opens when the user has selected text inside the list.
 *
 * `insertText` 覆盖「加到输入框」的落地处：团队会话的草稿不住在全局 inputValueAtom
 * 里，传进来的是它自己的 draft 写入器。
 */
export function useMessageSelectionContextMenu(insertText?: (text: string) => void): MessageSelectionContextMenuModel {
	const { t } = useTranslation("chat");
	const setInputValue = useSetAtom(inputValueAtom);
	const setFocusInputRequest = useSetAtom(focusInputRequestAtom);
	const containerRef = useRef<HTMLDivElement>(null);
	const [menuState, setMenuState] = useState<MessageSelectionMenuState | null>(null);

	const closeContextMenu = useCallback(() => setMenuState(null), []);

	const onContextMenuCapture = useCallback((event: MouseEvent<HTMLDivElement>) => {
		const selectedText = readSelectedTextInContainer(containerRef.current);
		if (!selectedText) return;
		event.preventDefault();
		event.stopPropagation();
		const position = clampPosition(event.clientX, event.clientY);
		const selection = window.getSelection();
		const anchor = selection?.anchorNode?.parentElement?.closest<HTMLElement>("[data-entry-id]");
		const focus = selection?.focusNode?.parentElement?.closest<HTMLElement>("[data-entry-id]");
		setMenuState({
			selectedText,
			...position,
			entryId: anchor && anchor === focus ? anchor.dataset.entryId : undefined,
			origin: anchor ?? undefined,
		});
	}, []);

	const handleCopy = useCallback(() => {
		const text = menuState?.selectedText ?? "";
		closeContextMenu();
		if (!text) return;
		void navigator.clipboard.writeText(text).catch((error) => {
			console.warn("[useMessageSelectionContextMenu] copy failed", error);
		});
	}, [closeContextMenu, menuState?.selectedText]);

	const handleAddToInput = useCallback(() => {
		const text = menuState?.selectedText ?? "";
		closeContextMenu();
		if (!text) return;
		if (insertText) {
			insertText(text);
			return;
		}
		// Clear then put the selection into the input bar.
		setInputValue(text);
		setFocusInputRequest((prev) => prev + 1);
	}, [closeContextMenu, insertText, menuState?.selectedText, setFocusInputRequest, setInputValue]);

	const contextMenu: MessageSelectionContextMenuViewProps | null = menuState
		? {
				labels: {
					addToInput: t("messageList.selectionContextMenu.addToInput"),
					copy: t("messageList.selectionContextMenu.copy"),
				},
				onAddToInput: handleAddToInput,
				onClose: closeContextMenu,
				onCopy: handleCopy,
				x: menuState.x,
				y: menuState.y,
			}
		: null;

	return {
		selection: menuState,
		close: closeContextMenu,
		containerRef,
		contextMenu,
		onContextMenuCapture,
	};
}
