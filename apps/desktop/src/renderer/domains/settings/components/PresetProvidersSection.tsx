import type { ModelsConfigData } from "@preload/api.js";
import { useSponsors } from "@shared/sponsors/useSponsors";
import { PresetProvidersSectionView } from "./PresetProvidersSectionView";
import { SponsoredProvidersSection } from "./SponsoredProvidersSection";
import { usePresetProvidersSectionModel } from "./usePresetProvidersSectionModel";

export function PresetProvidersSection({
	config,
	saveConfig,
}: {
	config: ModelsConfigData;
	saveConfig: (config: ModelsConfigData) => Promise<void>;
}): JSX.Element {
	const model = usePresetProvidersSectionModel({ config, saveConfig });
	const sponsors = useSponsors("provider-card");
	const sponsoredIds = new Set(sponsors.map((sponsor) => sponsor.providerId));
	return (
		<>
			<SponsoredProvidersSection sponsors={sponsors} model={model} />
			<PresetProvidersSectionView model={model} rows={model.rows.filter((row) => !sponsoredIds.has(row.id))} />
		</>
	);
}
