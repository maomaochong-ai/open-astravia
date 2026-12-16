// @vitest-environment jsdom
import type { SessionContextMenuViewProps } from "@astravia-org/theme-ui/project";
import type { ContextMenuNode } from "@astravia-org/theme-ui/shared";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SessionContextMenu } from "./SessionContextMenu";

const captured = vi.hoisted(() => ({ props: undefined as SessionContextMenuViewProps | undefined }));

const model = {
	canDelete: true,
	canOpenInFolder: true,
	canRename: true,
	extraItems: [
		{ kind: "item", id: "create-automation", label: "基于此会话创建自动化", onSelect: () => undefined },
	] as ContextMenuNode[],
	labels: { pin: "Pin", rename: "Rename", openInFolder: "Open folder", delete: "Delete" },
	onClose: () => undefined,
	onDelete: () => undefined,
	onOpenInFolder: () => undefined,
	onRename: () => undefined,
	onTogglePin: () => undefined,
};

vi.mock("../hooks/useSessionContextMenuModel", () => ({
	useSessionContextMenuModel: () => model,
}));
vi.mock("../hooks/useMoveSpaceMenu", () => ({
	useMoveSpaceMenu: () => ({
		kind: "submenu",
		id: "move-space",
		label: "Move to space",
		items: [],
	}),
}));
vi.mock("react-dom", async (importOriginal) => ({
	...(await importOriginal<typeof import("react-dom")>()),
	createPortal: (node: React.ReactNode) => node,
}));
vi.mock("@astravia-org/theme-ui/project/SessionContextMenuView", () => ({
	SessionContextMenuView: (props: SessionContextMenuViewProps) => {
		captured.props = props;
		return null;
	},
}));

describe("SessionContextMenu", () => {
	it("keeps automation and tag items when a move-to-space item is added", () => {
		render(
			<SessionContextMenu
				x={10}
				y={10}
				session={{ path: "/tmp/session.jsonl", cwd: "/tmp/project" } as never}
				allowMutations
				canTag
				independent
				onClose={() => undefined}
				onDelete={() => undefined}
			/>,
		);

		expect(captured.props?.extraItems?.map((item) => item.id)).toEqual(["create-automation", "move-space"]);
	});
});
