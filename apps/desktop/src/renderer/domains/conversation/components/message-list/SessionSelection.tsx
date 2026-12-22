import type { ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { ContextMenuView } from "@astravia-org/theme-ui/shared";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAnnotations } from "../annotations/AnnotationScope";
import { useMessageSelectionContextMenu } from "../../hooks/useMessageSelectionContextMenu";

/**
 * Selection-to-composer is a session capability, not a feed capability.
 * Team passes its own draft writer: its composer state is not the global session atom.
 */
export function SessionSelection({
	children,
	onAddToInput,
}: {
	children: ReactNode;
	onAddToInput?: (text: string) => void;
}) {
	const menu = useMessageSelectionContextMenu(onAddToInput);
	const annotations = useAnnotations();
	const { t } = useTranslation("chat");
	const selection = menu.selection;
	const items: ContextMenuNode[] = selection
		? [
				{
					kind: "item",
					id: "copy",
					label: t("messageList.selectionContextMenu.copy"),
					iconClassName: "icon-[solar--copy-linear]",
					onSelect: menu.onCopy,
				},
				{
					kind: "item",
					id: "add-to-input",
					label: t("messageList.selectionContextMenu.addToInput"),
					iconClassName: "icon-[solar--text-field-focus-linear]",
					onSelect: menu.onAddToInput,
				},
				...(annotations && selection.entryId
					? [
							{
								kind: "item" as const,
								id: "ask",
								label: t("annotations.ask"),
								iconClassName: "icon-[solar--chat-round-dots-linear]",
								onSelect: () => {
									const selected = menu.selection;
									menu.close();
									if (selected?.entryId)
										annotations.ask(
											selected.entryId,
											selected.selectedText.slice(0, 20000),
											selected.origin ?? null,
										);
								},
							},
						]
					: []),
			]
		: [];
	return (
		<div
			className="flex min-h-0 flex-1 flex-col"
			ref={menu.containerRef}
			onContextMenuCapture={menu.onContextMenuCapture}
		>
			{children}
			{selection ? (
				<ContextMenuView items={items} onClose={menu.close} x={selection.x} y={selection.y} />
			) : null}
		</div>
	);
}
