import { useTranslation } from "@astravia-org/plugin-sdk";
import { SettingSection } from "@astravia-org/theme-ui/plugin-ui";
import { Button, cn } from "@astravia-org/ui";
import type { JSX } from "react";
import { MINIMUM_AGENT_BROWSER_VERSION, type RuntimeStatus } from "../runtime/runtime-controller";

export interface RuntimeSectionProps {
	status: RuntimeStatus;
	onInstallRuntime: () => void;
	onInstallBrowser: () => void;
	onRecheck: () => void;
}

function statusKey(status: RuntimeStatus): string {
	switch (status.phase) {
		case "checking":
			return "console.status.checking";
		case "installing-runtime":
		case "installing-browser":
			return "console.status.installing";
		case "ready":
			return "console.status.ready";
		case "error":
			return "console.status.failed";
		case "outdated":
			return "console.status.outdated";
		case "browser-missing":
			return "console.status.browserMissing";
		default:
			return "console.status.missing";
	}
}

function isBusy(status: RuntimeStatus): boolean {
	return status.phase.startsWith("installing-") || status.phase === "checking";
}

function dotClass(status: RuntimeStatus): string {
	if (status.phase === "ready") return "bg-emerald-500";
	if (status.phase === "error") return "bg-destructive";
	if (status.phase === "outdated" || isBusy(status)) return "bg-amber-500";
	return "bg-muted-foreground";
}

/**
 * 运行时状态与安装向导——整页唯一真正的功能区。
 *
 * 安装分两步且第二步**不自动执行**：`agent-browser install` 会下载几百 MB 的
 * Chrome for Testing，而多数用户机器上已经有 Chrome 可以直接复用。第一步的输出里
 * 能读出本机有没有 Chrome，读得出来就据此决定是否提示第二步，读不出来就把选择交给用户。
 */
export function RuntimeSection({
	status,
	onInstallRuntime,
	onInstallBrowser,
	onRecheck,
}: RuntimeSectionProps): JSX.Element {
	const { t } = useTranslation();
	const busy = isBusy(status);
	const showBrowserStep = status.phase === "browser-missing";

	const hint = ((): string | null => {
		if (status.phase === "missing" || status.phase === "error") return t("console.installHint");
		if (status.phase === "outdated") {
			return t("console.outdatedHint", {
				found: status.version ?? "?",
				required: MINIMUM_AGENT_BROWSER_VERSION,
			});
		}
		if (showBrowserStep) return t("console.chromeMissing");
		if (status.phase === "ready") return t("console.readyHint");
		return null;
	})();

	const primaryAction = ((): { label: string; run: () => void } | null => {
		if (status.phase === "missing") return { label: t("console.install"), run: onInstallRuntime };
		if (status.phase === "error") return { label: t("console.retry"), run: onInstallRuntime };
		if (status.phase === "outdated") return { label: t("console.upgrade"), run: onInstallRuntime };
		if (showBrowserStep) return { label: t("console.install"), run: onInstallBrowser };
		return null;
	})();

	return (
		<SettingSection section={{ id: "browser-runtime", title: t("runtime.sectionLabel") }}>
			<div className="flex flex-col gap-2 px-4 py-3">
				<div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
					<span
						className={cn("size-2 shrink-0 rounded-full", dotClass(status), busy && "animate-pulse")}
						aria-hidden="true"
					/>
					<h3 className="text-[13px] font-medium text-foreground">{t(statusKey(status))}</h3>
					{status.version ? (
						<code className="text-[12px] text-muted-foreground">agent-browser {status.version}</code>
					) : null}

					<div className="ms-auto flex flex-wrap items-center gap-2">
						{primaryAction ? (
							<Button type="button" size="sm" onClick={primaryAction.run} disabled={busy}>
								{primaryAction.label}
							</Button>
						) : null}
						<Button type="button" size="sm" variant="outline" onClick={onRecheck} disabled={busy}>
							{t("console.recheck")}
						</Button>
					</div>
				</div>

				{hint ? <p className="text-[12px] leading-relaxed text-muted-foreground">{hint}</p> : null}
				{status.message ? <p className="text-[12px] text-destructive">{status.message}</p> : null}
				{status.phase.startsWith("installing-") || status.phase === "error" ? (
					// 安装输出可能很长且带 \r 进度条，锁高度并允许滚动，避免撑破布局。
					<pre
						className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 text-[11px] leading-normal text-muted-foreground"
						aria-label={t("console.status.installing")}
					>
						{status.recentOutput}
					</pre>
				) : null}
			</div>
		</SettingSection>
	);
}
