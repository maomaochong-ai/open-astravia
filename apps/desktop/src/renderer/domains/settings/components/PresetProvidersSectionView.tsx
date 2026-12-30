import { PresetProvidersSectionView as ThemePresetProvidersSectionView } from "@astravia-org/theme-ui/settings";
import { SETTINGS_SECTION } from "../registry";
import { PresetProviderRow } from "./PresetProviderRow";
import type {
	PresetProviderRow as PresetProviderRowModel,
	PresetProvidersSectionModel,
} from "./usePresetProvidersSectionModel";

export function PresetProvidersSectionView({
	model,
	rows = model.rows,
}: {
	model: PresetProvidersSectionModel;
	/** 要在这一节列出的行；赞助期内的服务商列在「赞助供应商」里，不重复出现。 */
	rows?: readonly PresetProviderRowModel[];
}): JSX.Element {
	return (
		<ThemePresetProvidersSectionView
			section={SETTINGS_SECTION["models-preset-providers"]}
			labels={model.labels}
			error={model.error}
			hasRows={rows.length > 0}
			loading={model.loading}
			refreshingCatalog={model.refreshingCatalog}
			onRefreshCatalog={() => void model.onRefreshCatalog()}
			rows={rows.map((row) => (
				<PresetProviderRowConnector key={row.id} row={row} model={model} />
			))}
		/>
	);
}

export function PresetProviderRowConnector({
	row,
	model,
	description,
	link,
}: {
	row: PresetProviderRowModel;
	model: PresetProvidersSectionModel;
	description?: string;
	link?: { readonly label: string; readonly onOpen: () => void };
}): JSX.Element {
	return (
		<PresetProviderRow
			row={row}
			description={description}
			link={link}
			draftKey={model.draftKeys[row.id] ?? ""}
			saving={model.saving}
			labels={model.labels}
			onToggleExpanded={model.onToggleExpanded}
			onToggleEditor={model.onToggleEditor}
			onDraftKeyChange={model.onDraftKeyChange}
			onAdopt={model.onAdopt}
			onRemove={model.onRemove}
			onToggleEnabled={model.onToggleEnabled}
			onOpenManagedGuide={model.onOpenManagedGuide}
			onTestModel={model.onTestModel}
			testStates={model.modelTestStates}
			onRefreshModels={model.onRefreshModels}
			onCopyApiKey={model.onCopyApiKey}
		/>
	);
}
