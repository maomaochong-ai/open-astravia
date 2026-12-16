import { lazy, Suspense } from "react";
import { ActionApprovalCenter } from "../shared/action-approval/ActionApprovalCenter";
import { CloudLoginCard } from "../shared/components/cloud-slots";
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
			{/* 登录卡片：设置 → 账户 未登录时点「登录」打开，居中弹层。 */}
			<CloudLoginCard />
			{routePainted && (
				<Suspense fallback={null}>
					<RootOverlayViews />
				</Suspense>
			)}
		</>
	);
}
