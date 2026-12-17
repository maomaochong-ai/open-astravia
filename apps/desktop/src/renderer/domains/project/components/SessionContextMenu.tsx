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
	/** 项目内会话跟着项目走，不给单独的「移动到空间」菜单。 */
	independent: boolean;
	onClose: () => void;
	onDelete: (session: SessionContextMenuSession) => void;
}

export function SessionContextMenu({
	x,
	y,
	session,
	allowMutations,
	canTag,
	independent,
	onClose,
	onDelete,
}: SessionContextMenuProps): JSX.Element {
	const model = useSessionContextMenuModel(session, allowMutations, canTag, onClose, onDelete);
	// 会话也能单独归到其它工作空间（团队会调用 teamSessionId，普通会话用文件路径）。
	// 但项目下的会话只能跟着项目走，单独搬过去它在新空间里也不会出现在任何项目下。
	const move = useMoveSpaceMenu(
		independent && !model.archived
			? { kind: "conversation", key: "teamSessionId" in session ? session.teamSessionId : session.path }
			: undefined,
		onClose,
	);
	// 模型产出的标签与「基于此会话创建自动化」必须和移动空间入口合并，不能互相覆盖。
	const items = [...(model.extraItems ?? []), ...(move ? [move] : [])];
	return createPortal(<SessionContextMenuView {...model} extraItems={items} x={x} y={y} />, document.body);
}
