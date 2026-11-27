import { DiagnosticsExportDialogView } from "@astravia-org/theme-ui/overlays";
import { useDiagnosticsExportDialogModel } from "./useDiagnosticsExportDialogModel";

/** Desktop 适配层：只把模型接到主题视图上。 */
export function DiagnosticsExportDialog(): JSX.Element {
	const model = useDiagnosticsExportDialogModel();

	return (
		<DiagnosticsExportDialogView
			visible={model.visible}
			phase={model.phase}
			labels={model.labels}
			savedFileName={model.savedFileName}
			errorMessage={model.errorMessage}
			onExport={model.onExport}
			onShowInFolder={model.onShowInFolder}
			onOpenIssue={model.onOpenIssue}
			onClose={model.onClose}
		/>
	);
}
