import { useState } from "react";
import { type ActiveActionApproval, useActionApproval } from "../../useActionApproval";
import { ApprovalRawFallback } from "../ApprovalParts";
import { useManageApprovalFrame } from "../useManageApprovalShell";
import { PLUGIN_SOURCE_ICONS, PluginApprovalStage, type PluginStageFact, PluginStageAddressRow } from "./PluginApprovalStage";
import { identifyPluginUrl, shortDigest } from "./plugin-install-identity";

interface InputData {
	operation: "install-from-url";
	url: string;
	grantedPermissions?: string[];
	enable?: boolean;
	expectedSha256?: string;
	expectedId?: string;
	expectedVersion?: string;
	approvalUi?: string;
}

function parseInput(input: unknown): InputData | null {
	if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
	const r = input as Record<string, unknown>;
	if (r.operation !== "install-from-url" || typeof r.url !== "string") return null;
	return r as unknown as InputData;
}

export function PluginsInstallFromUrlApproval(): JSX.Element | null {
	const approval = useActionApproval("plugins.install-from-url");
	if (!approval) return null;
	return <Content key={approval.request.approvalId} approval={approval} />;
}

function Content({ approval }: { approval: ActiveActionApproval }): JSX.Element {
	const { t, frameLabels } = useManageApprovalFrame();
	const { request, responding, error, approve, reject } = approval;
	const input = parseInput(request.input);
	const [url, setUrl] = useState(input?.url ?? "");
	const identity = identifyPluginUrl(url);
	const labels = frameLabels(request.permission, t("manageApproval.plugins.ops.install-from-url.confirm"));
	// 明文 HTTP 会让人以为「下载来的东西被改过」是正常的，标出来值得再看一眼。
	const insecure = url.trim().toLowerCase().startsWith("http://");
	const facts: PluginStageFact[] = [
		...(insecure
			? [
					{
						key: "insecure",
						label: t("manageApproval.plugins.install.insecure.label"),
						value: t("manageApproval.plugins.install.insecure.value"),
						tone: "warn" as const,
					},
				]
			: []),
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
			tag={{ icon: PLUGIN_SOURCE_ICONS.url, label: t("manageApproval.plugins.install.sources.url") }}
			name={identity.name}
			{...(identity.version ? { version: identity.version } : {})}
			{...(identity.detail ? { detail: identity.detail } : {})}
			rows={
				<PluginStageAddressRow
					label={t("manageApproval.fields.url")}
					value={url}
					editLabel={t("manageApproval.plugins.install.edit")}
					onChange={setUrl}
				/>
			}
			facts={facts}
			fallback={input ? undefined : <ApprovalRawFallback input={request.input} />}
			copy={{
				eyebrow: t("manageApproval.plugins.install.eyebrow"),
				title: t("manageApproval.plugins.ops.install-from-url.title"),
				summary: t("manageApproval.plugins.ops.install-from-url.summary"),
				whyConfirm: labels.permission,
				confirm: labels.confirm,
				reject: labels.reject,
				responding: labels.responding,
			}}
			responding={responding}
			countdown={approval.countdown.formatted}
			error={error}
			canApprove={url.trim().length > 0}
			onApprove={() =>
				input
					? approve({
							...input,
							url: url.trim(),
							approvalUi: input.approvalUi ?? "plugins.install-from-url",
						})
					: approve()
			}
			onReject={reject}
		/>
	);
}
