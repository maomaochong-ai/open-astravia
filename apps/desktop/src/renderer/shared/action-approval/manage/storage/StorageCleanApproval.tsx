import { StorageCleanListView } from "@astravia-org/theme-ui/action-approval";
import { type ActiveActionApproval, useActionApproval } from "../../useActionApproval";
import { ApprovalRawFallback } from "../ApprovalParts";
import { useManageApprovalFrame } from "../useManageApprovalShell";
import { useStorageCleanApprovalModel } from "./useStorageCleanApprovalModel";

export function StorageCleanApproval(): JSX.Element | null {
	const approval = useActionApproval("storage.clean");
	if (!approval) return null;
	return <StorageCleanApprovalContent key={approval.request.approvalId} approval={approval} />;
}

function StorageCleanApprovalContent({ approval }: { approval: ActiveActionApproval }): JSX.Element {
	const { ManageActionApprovalFrame, t, frameLabels } = useManageApprovalFrame();
	const model = useStorageCleanApprovalModel(approval, t);
	return (
		<ManageActionApprovalFrame
			presentation="dialog"
			title={t("manageApproval.storage.ops.clean.title")}
			summary={t("manageApproval.storage.ops.clean.summary")}
			icon="icon-[solar--ssd-square-linear]"
			badge={t("manageApproval.storage.ops.clean.badge")}
			destructive
			labels={frameLabels(approval.request.permission, t("manageApproval.storage.ops.clean.confirm"))}
			responding={approval.responding}
			countdown={approval.countdown.formatted}
			error={approval.error}
			onReject={approval.reject}
			onApprove={model.onApprove}
			canApprove={model.canApprove}
		>
			{model.readable ? (
				<StorageCleanListView items={model.items} summary={model.summary} onToggle={model.onToggle} />
			) : (
				!model.loading && (
					<ApprovalRawFallback
						input={approval.request.input}
						message={t("manageApproval.storage.ops.clean.outdated")}
					/>
				)
			)}
		</ManageActionApprovalFrame>
	);
}
