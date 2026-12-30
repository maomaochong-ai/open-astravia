import { ProviderIcon } from "@astravia-org/theme-ui/shared";
import { PresetProviderRowView } from "@astravia-org/theme-ui/settings";
import type { PresetProviderModelTestState } from "@astravia-org/theme-ui/settings";
import { PresetProviderModelsList } from "./PresetProviderModelsList";
import type {
	PresetProviderRow as PresetProviderRowModel,
	PresetProvidersSectionLabels,
} from "./usePresetProvidersSectionModel";

export function PresetProviderRow({
	row,
	description,
	link,
	draftKey,
	saving,
	labels,
	onToggleExpanded,
	onToggleEditor,
	onDraftKeyChange,
	onAdopt,
	onRemove,
	onToggleEnabled,
	onOpenManagedGuide,
	onTestModel,
	testStates,
	onRefreshModels,
	onCopyApiKey,
}: {
	row: PresetProviderRowModel;
	description?: string;
	link?: { readonly label: string; readonly onOpen: () => void };
	draftKey: string;
	saving: boolean;
	labels: PresetProvidersSectionLabels;
	onToggleExpanded: (row: PresetProviderRowModel) => void;
	onToggleEditor: (row: PresetProviderRowModel) => void;
	onDraftKeyChange: (rowId: string, key: string) => void;
	onAdopt: (row: PresetProviderRowModel) => Promise<void>;
	onRemove: (row: PresetProviderRowModel) => Promise<void>;
	onToggleEnabled: (row: PresetProviderRowModel, enabled: boolean) => Promise<void>;
	onOpenManagedGuide: () => void;
	onTestModel: (rowId: string, model: string) => Promise<void>;
	testStates: Readonly<Record<string, PresetProviderModelTestState>>;
	onRefreshModels: (row: PresetProviderRowModel) => Promise<void>;
	onCopyApiKey: (row: PresetProviderRowModel) => Promise<void>;
}): JSX.Element {
	const { websiteUrl } = row;
	return (
		<PresetProviderRowView
			row={row}
			description={description}
			link={link}
			draftKey={draftKey}
			saving={saving}
			labels={labels}
			onToggleExpanded={() => onToggleExpanded(row)}
			onToggleEditor={() => onToggleEditor(row)}
			onDraftKeyChange={(key) => onDraftKeyChange(row.id, key)}
			onAdopt={() => void onAdopt(row)}
			onRemove={() => void onRemove(row)}
			onToggleEnabled={(enabled) => void onToggleEnabled(row, enabled)}
			onOpenManagedGuide={row.managedBy ? onOpenManagedGuide : undefined}
			onOpenWebsite={websiteUrl ? () => void window.astravia.shell.openExternal(websiteUrl) : undefined}
			onRefreshModels={() => void onRefreshModels(row)}
			onCopyApiKey={() => void onCopyApiKey(row)}
			icon={<ProviderIcon symbol={row.icon} className="h-7 w-7 shrink-0" />}
			modelsList={
				<PresetProviderModelsList
					labels={labels}
					row={row}
					{...(onTestModel ? { onTestModel: (model: string) => void onTestModel(row.id, model) } : {})}
					{...(testStates ? { testStates: Object.fromEntries(
						Object.entries(testStates)
							.filter(([key]) => key.startsWith(`${row.id}/`))
							.map(([key, value]) => [key.slice(row.id.length + 1), value]),
					) } : {})}
				/>
			}
		/>
	);
}
