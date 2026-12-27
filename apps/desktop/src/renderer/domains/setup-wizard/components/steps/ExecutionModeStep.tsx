import { DESKTOP_DEFAULT_EXECUTION_MODE } from "@/shared/execution-mode-defaults";
import { cn } from "@shared/lib/utils";
import { type SessionExecutionMode, defaultExecutionModeAtom } from "@shared/store/atoms";
import { useAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface ExecutionModeStepModel {
	readonly mode: SessionExecutionMode;
	readonly sandboxUnavailableReason: string | null;
	readonly saving: boolean;
	readonly selectMode: (mode: SessionExecutionMode) => Promise<void>;
}

export function useExecutionModeStepModel(): ExecutionModeStepModel {
	const { t } = useTranslation(["common", "chat"]);
	const [mode, setMode] = useAtom(defaultExecutionModeAtom);
	const [sandboxUnavailableReasonKey, setSandboxUnavailableReasonKey] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		void window.astravia.config.get().then((config) => {
			if (cancelled) return;
			setMode(config.defaultExecutionMode ?? DESKTOP_DEFAULT_EXECUTION_MODE);
			const capability = config.sandbox ?? config.linuxSandbox;
			if (capability?.status === "unavailable") {
				setSandboxUnavailableReasonKey(capability.reason ?? "unknown_error");
				return;
			}
			setSandboxUnavailableReasonKey(null);
		});
		return () => {
			cancelled = true;
		};
	}, [setMode]);

	const selectMode = useCallback(
		async (nextMode: SessionExecutionMode) => {
			setSaving(true);
			try {
				await window.astravia.config.set({ defaultExecutionMode: nextMode });
				setMode(nextMode);
			} finally {
				setSaving(false);
			}
		},
		[setMode],
	);

	const sandboxUnavailableReason =
		sandboxUnavailableReasonKey === null
			? null
			: t(`chat:sandboxReason.${sandboxUnavailableReasonKey}`, { defaultValue: sandboxUnavailableReasonKey });

	return { mode, sandboxUnavailableReason, saving, selectMode };
}

export function ExecutionModeStepView({ model }: { model: ExecutionModeStepModel }): JSX.Element {
	const { t } = useTranslation("common");
	const sandboxDisabled = model.sandboxUnavailableReason !== null;

	return (
		<div className="flex w-full flex-col gap-5">
			<div className="text-center">
				<div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-border/50 bg-card/40">
					<span className="icon-[solar--shield-keyhole-linear] h-6 w-6 text-primary" />
				</div>
				<h2 className="text-[15px] font-semibold text-foreground">{t("setupWizard.executionMode.title")}</h2>
				<p className="mt-1 text-[12px] text-muted-foreground">{t("setupWizard.executionMode.subtitle")}</p>
			</div>

			<div className="space-y-2.5">
				<button
					type="button"
					disabled={model.saving || sandboxDisabled}
					onClick={() => void model.selectMode("sandbox")}
					className={cn(
						"flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
						model.mode === "sandbox" && !sandboxDisabled
							? "border-primary bg-primary/10 ring-1 ring-inset ring-primary/40"
							: "border-border/50 bg-card/40 hover:bg-accent/40",
						sandboxDisabled && "cursor-not-allowed opacity-60",
					)}
				>
					<span className="icon-[solar--shield-check-linear] mt-0.5 h-5 w-5 shrink-0 text-primary" />
					<div className="min-w-0 flex-1">
						<div className="text-[13px] font-medium text-foreground">{t("setupWizard.executionMode.sandbox")}</div>
						<p className="mt-0.5 text-[12px] text-muted-foreground">{t("setupWizard.executionMode.sandboxDesc")}</p>
						{model.sandboxUnavailableReason && (
							<p className="mt-1.5 text-[11px] text-amber-400">
								{t("setupWizard.executionMode.unavailable", { reason: model.sandboxUnavailableReason })}
							</p>
						)}
					</div>
				</button>

				<button
					type="button"
					disabled={model.saving}
					onClick={() => void model.selectMode("full-access")}
					className={cn(
						"flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
						model.mode === "full-access"
							? "border-primary bg-primary/10 ring-1 ring-inset ring-primary/40"
							: "border-border/50 bg-card/40 hover:bg-accent/40",
					)}
				>
					<span className="icon-[solar--shield-warning-linear] mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
					<div className="min-w-0 flex-1">
						<div className="text-[13px] font-medium text-foreground">{t("setupWizard.executionMode.fullAccess")}</div>
						<p className="mt-0.5 text-[12px] text-muted-foreground">
							{t("setupWizard.executionMode.fullAccessDesc")}
						</p>
					</div>
				</button>
			</div>
		</div>
	);
}

export function ExecutionModeStep(): JSX.Element {
	const model = useExecutionModeStepModel();
	return <ExecutionModeStepView model={model} />;
}
