import { useTranslation } from "react-i18next";
import { type ActiveActionApproval, useActionApproval } from "../../useActionApproval";
import { ApprovalRawFallback } from "../ApprovalParts";
import { PluginApprovalStage } from "./PluginApprovalStage";
import { pluginStageCommonCopy, usePluginStageTarget } from "./usePluginStageTarget";

function parseId(input: unknown): string | null {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
	const r = input as Record<string, unknown>;
	return r.operation === "uninstall" && typeof r.id === "string" ? r.id : null;
}

export function PluginsUninstallApproval(): JSX.Element | null {
	const approval = useActionApproval("plugins.uninstall");
	if (!approval) return null;
	return <Content key={approval.request.approvalId} approval={approval} />;
}

function Content({ approval }: { approval: ActiveActionApproval }): JSX.Element {
	const { t } = useTranslation("common");
	const { request, responding, error, approve, reject } = approval;
	const id = parseId(request.input);
	const target = usePluginStageTarget(id ?? undefined);
	return (
		<PluginApprovalStage
			destructive
			tag={{ icon: "icon-[solar--trash-bin-minimalistic-linear]", label: t("manageApproval.plugins.stage.tags.uninstall") }}
			icon={target.icon}
			name={target.name}
			version={target.version}
			detail={target.detail}
			facts={target.facts}
			fallback={id ? undefined : <ApprovalRawFallback input={request.input} />}
			notice={t("manageApproval.plugins.ops.uninstall.warning")}
			copy={{
				...pluginStageCommonCopy(t, request.permission, "manage"),
				title: t("manageApproval.plugins.stage.titles.uninstall"),
				summary: t("manageApproval.plugins.stage.summaries.uninstall"),
				confirm: t("manageApproval.plugins.ops.uninstall.confirm"),
			}}
			responding={responding}
			countdown={approval.countdown.formatted}
			error={error}
			canApprove={Boolean(id)}
			onReject={reject}
			onApprove={() => approve()}
		/>
	);
}
