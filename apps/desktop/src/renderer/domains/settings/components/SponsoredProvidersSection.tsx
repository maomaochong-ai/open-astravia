import type { SponsorItem } from "@shared/sponsors/useSponsors";
import { SponsoredProviderLinkRowView, SponsoredProvidersSectionView } from "@astravia-org/theme-ui/settings";
import { ProviderIcon } from "@astravia-org/theme-ui/shared";
import { useTranslation } from "react-i18next";
import { PresetProviderRowConnector } from "./PresetProvidersSectionView";
import type { PresetProvidersSectionModel } from "./usePresetProvidersSectionModel";

/** 合作期内的赞助方。有模型服务的与预设服务商一样能直接启用，没有的只给介绍和链接。 */
export function SponsoredProvidersSection({
	sponsors,
	model,
}: {
	readonly sponsors: readonly SponsorItem[];
	readonly model: PresetProvidersSectionModel;
}): JSX.Element | null {
	const { t } = useTranslation("settings");
	if (sponsors.length === 0) return null;
	return (
		<SponsoredProvidersSectionView title={t("sponsoredProviders")}>
			{sponsors.map((sponsor) => {
				const link = { label: t("visitWebsite"), onOpen: sponsor.onOpen };
				const row = model.rows.find((candidate) => candidate.id === sponsor.providerId);
				return row ? (
					<PresetProviderRowConnector
						key={sponsor.id}
						row={row}
						model={model}
						description={sponsor.tagline}
						link={link}
					/>
				) : (
					<SponsoredProviderLinkRowView
						key={sponsor.id}
						name={sponsor.name}
						description={sponsor.tagline}
						icon={<ProviderIcon symbol={sponsor.icon} className="h-7 w-7" />}
						linkLabel={link.label}
						onOpenLink={link.onOpen}
					/>
				);
			})}
		</SponsoredProvidersSectionView>
	);
}
