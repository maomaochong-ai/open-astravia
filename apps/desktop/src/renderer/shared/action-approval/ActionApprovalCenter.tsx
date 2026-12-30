import { useSetAtom } from "jotai";
import { useEffect } from "react";
import { reportRendererIpcReady } from "../lib/renderer-suspend-guard";
import { autoRejectActionApprovalAtom, enqueueActionApprovalAtom } from "../store/action-approval-atoms";

export function ActionApprovalCenter(): null {
	const enqueue = useSetAtom(enqueueActionApprovalAtom);
	const autoReject = useSetAtom(autoRejectActionApprovalAtom);

	useEffect(() => {
		const disposeRequest = window.astravia.actionApproval.onRequest((request) => {
			enqueue(request);
		});
		const disposeTimeout = window.astravia.actionApproval.onTimeout((event) => {
			autoReject(event.approvalId);
		});
		// 等本次提交的所有被动副作用跑完再通知主进程：重新加载后的主进程事件
		// （审批、通知跳转、截图结果）只会在渲染端挂好监听器后再发送。
		queueMicrotask(() => reportRendererIpcReady());
		return () => {
			disposeRequest();
			disposeTimeout();
		};
	}, [autoReject, enqueue]);

	return null;
}
