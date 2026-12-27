import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button } from "@astravia-org/ui";
import type { ListMode } from "../git/fileTree";
import { ListViewIcon, TreeViewIcon } from "./icons";

/** Switches a file list between flat rows and a directory tree; shows the layout it switches to. */
export function ListModeButton({ mode, onToggle }: { mode: ListMode; onToggle: () => void }): JSX.Element {
	const { t } = useTranslation();
	const label = t(mode === "tree" ? "view.switchToFlat" : "view.switchToTree");
	return (
		<Button type="button" variant="ghost" size="icon-xs" onClick={onToggle} title={label} aria-label={label}>
			{mode === "tree" ? <ListViewIcon className="size-3.5" /> : <TreeViewIcon className="size-3.5" />}
		</Button>
	);
}
