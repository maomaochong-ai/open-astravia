import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type ActiveActionApproval, useActionApproval } from "../../useActionApproval";
import { ApprovalRawFallback } from "../ApprovalParts";
import { PluginApprovalStage, PluginStageChoiceRow } from "./PluginApprovalStage";
import { pluginStageCommonCopy, usePluginStageTarget } from "./usePluginStageTarget";

interface Input {
	operation: "set-enabled";
	id: string;
	enabled: boolean;
	approvalUi?: string;
}

function parseInput(input: unknown): Input | null {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
	const r = input as Record<string, unknown>;
	if (r.operation !== "set-enabled" || typeof r.id !== "string" || typeof r.enabled !== "boolean") return null;
	return {
		operation: "set-enabled",
		id: r.id,
		enabled: r.enabled,
		approvalUi: typeof r.approvalUi === "string" ? r.approvalUi : undefined,
	};
}

export function PluginsSetEnabledApproval(): JSX.Element | null {
	const approval = useActionApproval("plugins.set-enabled");
	if (!approval) return null;
	return <Content key={approval.request.approvalId} approval={approval} />;
}

function Content({ approval }: { approval: ActiveActionApproval }): JSX.Element {
	const { t } = useTranslation("common");
	const { request, responding, error, approve, reject } = approval;
	const input = parseInput(request.input);
	const [enabled, setEnabled] = useState(input?.enabled ?? true);
	const target = usePluginStageTarget(input?.id);

	const enableLabel = t("manageApproval.plugins.stage.tags.enable");
	const disableLabel = t("manageApproval.plugins.stage.tags.disable");

	return (
		<PluginApprovalStage
			tag={{
				icon: enabled ? "icon-[solar--play-circle-linear]" : "icon-[solar--pause-circle-linear]",
				label: enabled ? enableLabel : disableLabel,
			}}
			icon={target.icon}
			name={target.name}
			version={target.version}
			detail={target.detail}
			// 开/关可以在卡片里改选：请求说「关」，用户可能更想「开」。
			rows={
				<div className="pb-1">
					<PluginStageChoiceRow
						label={t("manageApproval.plugins.stage.facts.willBecome")}
						value={enabled}
						options={[
							{ value: true, label: enableLabel },
							{ value: false, label: disableLabel },
						]}
						onChange={setEnabled}
					/>
				</div>
			}
			facts={target.facts}
			fallback={input ? undefined : <ApprovalRawFallback input={request.input} />}
			copy={{
				...pluginStageCommonCopy(t, request.permission, "manage"),
				title: t(`manageApproval.plugins.stage.titles.${enabled ? "enable" : "disable"}`),
				summary: t(`manageApproval.plugins.stage.summaries.${enabled ? "enable" : "disable"}`),
				confirm: t(`manageApproval.plugins.stage.confirms.${enabled ? "enable" : "disable"}`),
			}}
			responding={responding}
			countdown={approval.countdown.formatted}
			error={error}
			canApprove={Boolean(input)}
			onReject={reject}
			onApprove={() =>
				input
					? approve({
							operation: "set-enabled",
							id: input.id,
							enabled,
							approvalUi: input.approvalUi ?? "plugins.set-enabled",
						})
					: approve()
			}
		/>
	);
}
