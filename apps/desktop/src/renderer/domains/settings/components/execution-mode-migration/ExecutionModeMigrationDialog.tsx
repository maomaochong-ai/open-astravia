import { Button } from "@astravia-org/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@astravia-org/ui/dialog";
import { useTranslation } from "react-i18next";
import {
	type ExecutionModeMigrationModel,
	useExecutionModeMigrationModel,
} from "./useExecutionModeMigrationModel";

export function ExecutionModeMigrationDialogView({ model }: { model: ExecutionModeMigrationModel }): JSX.Element | null {
	const { t } = useTranslation("settings");
	if (!model.open) return null;

	return (
		<Dialog
			open={model.open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) model.onDismiss();
			}}
		>
			<DialogContent className="max-w-[440px]">
				<DialogHeader>
					<DialogTitle>{t("executionModeMigration.title")}</DialogTitle>
					<DialogDescription>{t("executionModeMigration.body")}</DialogDescription>
				</DialogHeader>
				{model.sandboxUnavailableReason && (
					<div className="rounded-lg border border-amber-500/30 bg-amber-500/15 px-3 py-2 text-[12px] text-amber-400">
						{model.sandboxUnavailableReason}
					</div>
				)}
				<DialogFooter className="gap-2 sm:gap-2">
					<Button variant="outline" disabled={model.saving} onClick={() => void model.onKeepFullAccess()}>
						{t("executionModeMigration.keepFullAccess")}
					</Button>
					<Button
						disabled={model.saving || model.sandboxUnavailableReason !== null}
						onClick={() => void model.onChooseSandbox()}
					>
						{t("executionModeMigration.useSandbox")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

export function ExecutionModeMigrationDialog(): JSX.Element | null {
	const model = useExecutionModeMigrationModel();
	return <ExecutionModeMigrationDialogView model={model} />;
}
