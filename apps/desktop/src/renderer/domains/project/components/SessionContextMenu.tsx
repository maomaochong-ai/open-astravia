import type { SessionContextMenuSession } from "@shared/store/atoms";
import { SessionContextMenuView } from "@astravia-org/theme-ui/project/SessionContextMenuView";
import { useMoveSpaceMenu } from "../hooks/useMoveSpaceMenu";
import { createPortal } from "react-dom";
import { useSessionContextMenuModel } from "../hooks/useSessionContextMenuModel";

interface SessionContextMenuProps {
	x: number;
	y: number;
	session: SessionContextMenuSession;
	allowMutations: boolean;
	canTag: boolean;
	onClose: () => void;
	onDelete: (session: SessionContextMenuSession) => void;
}

export function SessionContextMenu({
	x,
	y,
	session,
	allowMutations,
	canTag,
	onClose,
	onDelete,
}: SessionContextMenuProps): JSX.Element {
	const model = useSessionContextMenuModel(session, allowMutations, canTag, onClose, onDelete);
	// 会话也能单独归到其它工作空间（团队会调用 teamSessionId，普通会话用文件路径）。
	const move = useMoveSpaceMenu(
		{ kind: "conversation", key: "teamSessionId" in session ? session.teamSessionId : session.path },
		onClose,
	);
	const items = move ? [move] : [];
	return createPortal(<SessionContextMenuView {...model} extraItems={items} x={x} y={y} />, document.body);
}
