import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button } from "@shared/components/ui/button";
import { openSessionFnRef, sessionExecutionModeAtom } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import { atom, useAtom, useSetAtom } from "jotai";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type SandboxUnavailableInfo, sandboxUnavailableOf } from "@/shared/sandbox-unavailable";
import { WorktreeStageCard, WorktreeStageRow } from "./WorktreeStageCard";

export const SANDBOX_DOCS_URL = "https://docs.astravia.dev/core/context-tools-and-permissions/";

/** 因沙盒不可用而没能打开的会话。 */
export interface SandboxUnavailableSession extends SandboxUnavailableInfo {
	readonly cwd: string;
	/** 打开已有会话时才有；新会话的输入已放回输入框，由用户重新发送。 */
	readonly sessionPath?: string;
}

export const sandboxUnavailableSessionAtom = atom<SandboxUnavailableSession | null>(null);

const PLATFORM_NAMES: Readonly<Record<string, string>> = { win32: "Windows", darwin: "macOS", linux: "Linux" };

/**
 * 沙盒起不来、会话没建成时的说明：不静默降级，由用户决定重新检测，还是让这个会话以完全访问运行。
 */
export function SandboxUnavailableStage(): JSX.Element {
	const { t } = useTranslation("chat");
	const [blocked, setBlocked] = useAtom(sandboxUnavailableSessionAtom);
	const setExecutionMode = useSetAtom(sessionExecutionModeAtom);
	const navigate = useNavigate();
	const [checking, setChecking] = useState(false);
	const platform = blocked ? (PLATFORM_NAMES[blocked.platform] ?? blocked.platform) : "";

	const recheck = async (): Promise<void> => {
		if (!blocked) return;
		setChecking(true);
		try {
			await window.astravia.config.recheckSandbox();
			setBlocked(null);
			if (blocked.sessionPath) await openSessionFnRef.current?.(blocked.cwd, blocked.sessionPath);
			else showToast({ variant: "success", title: t("sandboxUnavailable.recovered"), message: t("sandboxUnavailable.resend") });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const latest = sandboxUnavailableOf(message);
			if (latest) setBlocked({ ...blocked, ...latest });
			showToast({
				variant: "error",
				title: t("sandboxUnavailable.stillUnavailable"),
				message: latest ? "" : message,
			});
		} finally {
			setChecking(false);
		}
	};

	const switchToFullAccess = (): void => {
		if (!blocked) return;
		setBlocked(null);
		if (blocked.sessionPath) void openSessionFnRef.current?.(blocked.cwd, blocked.sessionPath, "full-access");
		else setExecutionMode("full-access");
	};

	return (
		<DialogPrimitive.Root open={blocked !== null} onOpenChange={(open) => !open && !checking && setBlocked(null)}>
			<StageDialogContent
				closeLabel={t("sandboxUnavailable.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<WorktreeStageCard
						tone="danger"
						icon="icon-[solar--shield-warning-linear]"
						tag={t("sandboxUnavailable.tag")}
						tagIcon="icon-[solar--danger-circle-linear]"
						title={t("sandboxUnavailable.cardTitle", { platform })}
					>
						<WorktreeStageRow label={t("sandboxUnavailable.reason")}>
							<span className="font-medium text-foreground">
								{blocked ? t(`sandboxReason.${blocked.reason}`, { defaultValue: blocked.reason }) : ""}
							</span>
						</WorktreeStageRow>
						{blocked?.details ? (
							<WorktreeStageRow label={t("sandboxUnavailable.details")}>
								<span className="max-h-32 min-w-0 overflow-y-auto font-mono text-[12px] break-words whitespace-pre-wrap text-muted-foreground select-text">
									{blocked.details}
								</span>
							</WorktreeStageRow>
						) : null}
					</WorktreeStageCard>
				}
			>
				<DialogPrimitive.Title className="text-[20px] font-semibold text-foreground">
					{t("sandboxUnavailable.title")}
				</DialogPrimitive.Title>
				<DialogPrimitive.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{t(blocked?.sessionPath ? "sandboxUnavailable.bodyExisting" : "sandboxUnavailable.body")}
				</DialogPrimitive.Description>
				<Button variant="primary" className="mt-7 w-full" disabled={checking} onClick={() => void recheck()}>
					{t(checking ? "sandboxUnavailable.checking" : "sandboxUnavailable.recheck")}
				</Button>
				<Button variant="ghost" size="sm" className="mt-2 w-full" disabled={checking} onClick={switchToFullAccess}>
					{t("sandboxUnavailable.useFullAccessOnce")}
				</Button>
				{blocked?.platform === "linux" ? (
					<Button
						variant="ghost"
						size="sm"
						className="mt-2 w-full"
						onClick={() => void window.astravia.shell.openExternal(SANDBOX_DOCS_URL)}
					>
						{t("sandboxUnavailable.installGuide")}
					</Button>
				) : null}
				<Button
					variant="ghost"
					size="sm"
					className="mt-2 w-full"
					disabled={checking}
					onClick={() => {
						setBlocked(null);
						void navigate({ to: "/settings/$tab", params: { tab: "general" }, search: {} });
					}}
				>
					{t("sandboxUnavailable.openSettings")}
				</Button>
			</StageDialogContent>
		</DialogPrimitive.Root>
	);
}
