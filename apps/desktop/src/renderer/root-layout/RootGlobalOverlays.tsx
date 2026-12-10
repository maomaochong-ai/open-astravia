import { lazy, Suspense } from "react";
import { ActionApprovalCenter } from "../shared/action-approval/ActionApprovalCenter";
import { CloudLoginPopover } from "../shared/components/cloud-slots";
import { SshPromptDialog } from "../shared/components/SshPromptDialog";
import { UiZoomHud } from "../shared/components/UiZoomHud";
import { useAtomValue } from "jotai";
import { initialRoutePaintedAtom } from "./initial-route-paint-state";

const RootOverlayViews = lazy(() =>
	import("./RootOverlayViews").then((module) => ({ default: module.RootOverlayViews })),
);

export function RootGlobalOverlays(): JSX.Element {
	const routePainted = useAtomValue(initialRoutePaintedAtom);
	return (
		<>
			{/* Keep receiving requests while the presenter chunk is loading. */}
			<ActionApprovalCenter />
			<SshPromptDialog />
			<UiZoomHud />
			{/* 登录浮层入口现在是设置页的「登录」，浮层本身锚在窗口左下角，与侧栏是否展开无关。 */}
			<CloudLoginPopover />
			{routePainted && (
				<Suspense fallback={null}>
					<RootOverlayViews />
				</Suspense>
			)}
		</>
	);
}
