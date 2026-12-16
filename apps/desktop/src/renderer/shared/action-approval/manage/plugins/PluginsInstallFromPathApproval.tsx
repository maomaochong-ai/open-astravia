import { useState } from "react";
import { type ActiveActionApproval, useActionApproval } from "../../useActionApproval";
import { ApprovalRawFallback } from "../ApprovalParts";
import { useManageApprovalFrame } from "../useManageApprovalShell";
import { PLUGIN_SOURCE_ICONS, PluginApprovalStage, type PluginStageFact, PluginStageAddressRow } from "./PluginApprovalStage";
import {
	buildInstallFromPathApprovalInput,
	type PluginInstallFromPathApprovalInput,
} from "./plugin-install-approval-input";
import { identifyPluginPath, shortDigest } from "./plugin-install-identity";

function parseInput(input: unknown): PluginInstallFromPathApprovalInput | null {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
	const r = input as Record<string, unknown>;
	if (r.operation !== "install-from-path" || typeof r.path !== "string") return null;
	return r as unknown as PluginInstallFromPathApprovalInput;
}

export function PluginsInstallFromPathApproval(): JSX.Element | null {
	const approval = useActionApproval("plugins.install-from-path");
	if (!approval) return null;
	return <Content key={approval.request.approvalId} approval={approval} />;
}

function Content({ approval }: { approval: ActiveActionApproval }): JSX.Element {
	const { t, frameLabels } = useManageApprovalFrame();
	const { request, responding, error, approve, reject } = approval;
	const input = parseInput(request.input);
	const [path, setPath] = useState(input?.path ?? "");
	const npmDistribution =
		input?.source === "npm" &&
		input.npm &&
		typeof input.npm.packageName === "string" &&
		typeof input.npm.requestedSpec === "string"
			? input.npm
			: undefined;
	const operationKey = npmDistribution ? "install-from-npm" : "install-from-path";
	const identity = npmDistribution
		? {
				name: npmDistribution.packageName,
				...(npmDistribution.resolvedVersion ? { version: npmDistribution.resolvedVersion } : {}),
			}
		: identifyPluginPath(path);
	const labels = frameLabels(request.permission, t(`manageApproval.plugins.ops.${operationKey}.confirm`));
	const facts: PluginStageFact[] = [
		...(input?.expectedId ? [{ key: "id", label: t("manageApproval.fields.pluginId"), value: input.expectedId }] : []),
		...(input?.expectedVersion
			? [{ key: "version", label: t("manageApproval.fields.expectedVersion"), value: input.expectedVersion, mono: true }]
			: []),
		...(input?.expectedSha256
			? [
					{
						key: "sha256",
						label: t("manageApproval.fields.expectedSha256"),
						value: shortDigest(input.expectedSha256),
						mono: true,
					},
				]
			: []),
		...(npmDistribution
			? [{ key: "spec", label: t("manageApproval.fields.packageSpec"), value: npmDistribution.requestedSpec }]
			: []),
		{
			key: "enable",
			label: t("manageApproval.fields.enabled"),
			value: input?.enable === false ? t("manageApproval.off") : t("manageApproval.on"),
			tone: "on" as const,
		},
		...(input?.grantedPermissions?.length
			? [
					{
						key: "permissions",
						label: t("manageApproval.fields.permissions"),
						value: String(input.grantedPermissions.length),
					},
				]
			: []),
	];

	return (
		<PluginApprovalStage
			tag={{
				icon: npmDistribution ? PLUGIN_SOURCE_ICONS.npm : PLUGIN_SOURCE_ICONS.archive,
				label: t(
					npmDistribution
						? "manageApproval.plugins.install.sources.npm"
						: "manageApproval.plugins.install.sources.archive",
				),
			}}
			name={identity.name}
			{...(identity.version ? { version: identity.version } : {})}
			// npm 包的地址不可改（版本在解析阶段就定死了），所以只有本地包给可编辑路径。
			rows={
				npmDistribution ? undefined : (
					<PluginStageAddressRow
						label={t("manageApproval.fields.path")}
						value={path}
						editLabel={t("manageApproval.plugins.install.edit")}
						onChange={setPath}
					/>
				)
			}
			facts={facts}
			fallback={input ? undefined : <ApprovalRawFallback input={request.input} />}
			copy={{
				eyebrow: t("manageApproval.plugins.install.eyebrow"),
				title: t(`manageApproval.plugins.ops.${operationKey}.title`),
				summary: t(`manageApproval.plugins.ops.${operationKey}.summary`),
				whyConfirm: labels.permission,
				confirm: labels.confirm,
				reject: labels.reject,
				responding: labels.responding,
			}}
			responding={responding}
			countdown={approval.countdown.formatted}
			error={error}
			canApprove={npmDistribution ? true : path.trim().length > 0}
			onApprove={() => (input ? approve(buildInstallFromPathApprovalInput(input, path)) : approve())}
			onReject={reject}
		/>
	);
}
