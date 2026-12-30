import { useNavigate } from "@tanstack/react-router";
import { cn } from "@astravia-org/ui";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useAbilityText } from "../../hooks/useAbilityText";
import { resolveAbilitySourcePresentation } from "../../lib/ability-source-presentation";
import type { AbilitiesModel, AbilityItem } from "../../types";
import { AbilityIcon } from "../AbilityIcon";
import { DETAIL_ICON_TILE } from "./ability-detail-surface";

function sourceName(item: AbilityItem, t: TFunction<"abilities">): string {
	const source = resolveAbilitySourcePresentation(item.catalogSource);
	return "name" in source ? source.name : t(source.nameKey);
}

/** 来源作为 Meta 的最后一行展示；GitHub 仓库链接与来源名收在同一个值区域。 */
export function AbilitySourceMetaRow({ item }: { item: AbilityItem }): JSX.Element {
	const { t } = useTranslation("abilities");
	const source = resolveAbilitySourcePresentation(item.catalogSource);

	return (
		<div className="flex items-start gap-3">
			<dt className="w-20 shrink-0 text-muted-foreground">{t("detail.source.title")}</dt>
			<dd className="min-w-0 flex-1 text-muted-foreground">
				<span className="block text-foreground/80">{"name" in source ? source.name : t(source.nameKey)}</span>
				{source.repository ? (
					<a
						href={source.repository}
						target="_blank"
						rel="noreferrer"
						className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-primary underline-offset-2 hover:underline"
					>
						{source.repository}
						<span className="icon-[solar--arrow-right-up-linear] h-3 w-3 shrink-0" />
					</a>
				) : null}
			</dd>
		</div>
	);
}

/** 保留来源冲突和同名能力切换，但与来源元信息一起下沉到页尾。 */
export function AbilitySourceRelations({
	item,
	model,
}: {
	item: AbilityItem;
	model: AbilitiesModel;
}): JSX.Element | null {
	const { t } = useTranslation("abilities");
	const navigate = useNavigate();
	const resolveText = useAbilityText();
	const sameNameItems = (item.sameNameIds ?? [])
		.map((id) => model.findById(id))
		.filter((candidate): candidate is AbilityItem => candidate !== null);
	const hasConflict = Boolean(item.installConflictIds?.length);

	if (!hasConflict && sameNameItems.length === 0) return null;

	return (
		<div className="mt-6 flex flex-col gap-3">
			{hasConflict ? (
				<p className="rounded-lg bg-amber-500/15 px-3 py-2 text-[11px] text-amber-400">
					{t("detail.source.installConflict")}
				</p>
			) : null}

			{sameNameItems.length > 0 ? (
				<div>
					<h3 className="text-[11px] font-medium text-muted-foreground/70">
						{t("detail.source.sameNameTitle", { count: sameNameItems.length })}
					</h3>
					<ul className="mt-2 flex flex-col gap-1.5">
						{sameNameItems.map((candidate) => {
							const text = resolveText(candidate);
							return (
								<li key={candidate.id}>
									<button
										type="button"
										className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-foreground/[0.06]"
										onClick={() =>
											void navigate({
												to: "/abilities",
												search: { detail: candidate.id },
											})
										}
									>
										<AbilityIcon
											icon={candidate.icon}
											type={candidate.type}
											className={cn("h-8 w-8 rounded-lg", DETAIL_ICON_TILE)}
											iconClassName="h-3.5 w-3.5"
										/>
										<span className="min-w-0 flex-1">
											<span className="block truncate text-[12px] font-medium text-foreground">
												{text.title}
											</span>
											<span className="block truncate text-[10px] text-muted-foreground/60">
												{sourceName(candidate, t)}
											</span>
										</span>
										<span className="icon-[solar--alt-arrow-right-linear] h-3.5 w-3.5 text-muted-foreground/50" />
									</button>
								</li>
							);
						})}
					</ul>
				</div>
			) : null}
		</div>
	);
}
