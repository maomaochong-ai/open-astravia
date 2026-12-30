import { SegmentedControl } from "@astravia-org/theme-ui/shared";
import { Button, cn, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { motion } from "motion/react";
import { useAtomValue } from "jotai";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { defaultConversationCwdAtom } from "@shared/store/project-atoms";
import { CapabilitiesTour } from "@shared/tour";
import { useNavigate } from "@tanstack/react-router";
import { resolveCategoryLabel } from "../lib/ability-presentation";
import { prefillGitHubBuildChat } from "../lib/github-build-request";
import {
	ABILITY_CATEGORY_ASTRAVIA_BUILTIN,
	ABILITY_CATEGORY_CONNECTORS,
	ABILITY_CATEGORY_OTHER,
	ABILITY_GROUP_COMMUNITY,
	ABILITY_GROUP_PERSONAL_SKILLS,
	ABILITY_GROUP_PERSONAL_TOOLS,
	ABILITY_GROUP_SWARM_SKILLS,
	ABILITY_GROUP_UNIVERSAL_SKILLS,
	EMPTY_ABILITY_FILTER,
	type AbilitiesModel,
	type AbilityGroup,
	type AbilityScope,
} from "../types";
import { AbilitiesBanner } from "./AbilitiesBanner";
import { AbilityCard, type AbilityCardActions } from "./AbilityCard";
import { AbilityFilterMenu, countActiveAbilityFilters } from "./AbilityFilterMenu";
import { AbilityMcpDialogs } from "./AbilityMcpDialogs";
import { AbilityUpdatesStage } from "./AbilityUpdatesStage";
import { AddAbilityMenu } from "./AddAbilityMenu";
import { GitHubInstallStage } from "./GitHubInstallStage";
import { MarketplaceSourcesDialog } from "./MarketplaceSourcesDialog";
import { SwarmSkillCard } from "./swarm/SwarmSkillCard";
import { SwarmSkillStage, type SwarmSkillStageTarget } from "./swarm/SwarmSkillStage";

const easeOut = [0.22, 1, 0.36, 1] as const;

/** 能力页不带项目目录列举技能，通用技能只会来自这一处。 */
const UNIVERSAL_SKILLS_DIRECTORY = "~/.agents/skills";

export interface AbilitiesPageViewProps {
	model: AbilitiesModel;
}

export function AbilitiesPageView({ model }: AbilitiesPageViewProps): JSX.Element {
	const { t, i18n } = useTranslation("abilities");
	const navigate = useNavigate();
	const skillFileInputRef = useRef<HTMLInputElement>(null);
	const pluginFileInputRef = useRef<HTMLInputElement>(null);
	const [sourcesDialogOpen, setSourcesDialogOpen] = useState(false);
	const [gitHubStageOpen, setGitHubStageOpen] = useState(false);
	const conversationCwd = useAtomValue(defaultConversationCwdAtom);
	const [swarmStage, setSwarmStage] = useState<SwarmSkillStageTarget | null>(null);
	const isPublic = model.scope === "discover" || (model.scope as string) === "public";
	const filtered = countActiveAbilityFilters(model.filter) > 0;
	// 「公开」只剩一组时（搜索命中很少）标题不提供任何区分，直接列卡片；「个人」的标题说明来路，始终显示。
	const showGroupHeadings = !isPublic || model.groups.length > 1;
	const groupLabel = (group: AbilityGroup): string => {
		// 客户端合成的分组没有译名块，展示名走 i18n；其余分类用目录自带的译名。
		switch (group.category) {
			case ABILITY_CATEGORY_CONNECTORS:
				return t("group.connectors");
			case ABILITY_CATEGORY_OTHER:
				return t("group.other");
			case ABILITY_CATEGORY_ASTRAVIA_BUILTIN:
				return t("group.astraviaBuiltin");
			case ABILITY_GROUP_COMMUNITY:
				return t("group.community");
			case ABILITY_GROUP_PERSONAL_SKILLS:
				return t("group.personalSkills");
			case ABILITY_GROUP_PERSONAL_TOOLS:
				return t("group.personalTools");
			case ABILITY_GROUP_SWARM_SKILLS:
				return t("group.swarmSkills");
			case ABILITY_GROUP_UNIVERSAL_SKILLS:
				return t("group.universalSkills");
			default:
				return resolveCategoryLabel(group.category, group.categoryI18n, i18n.language);
		}
	};
	// 卡片是长列表的行组件：只有把回调引用固定下来，`memo` 才能在搜索/操作状态下跳过没变的行。
	const cardActions = useMemo<AbilityCardActions>(
		() => ({
			install: model.install,
			uninstall: model.uninstall,
			toggle: model.toggle,
			reloadPlugin: model.reloadPlugin,
			setup: model.setup,
			configure: model.configure,
			edit: model.edit,
			revokeAuthorization: model.revokeAuthorization,
			sharePlugin: model.sharePlugin,
		}),
		[
			model.install,
			model.uninstall,
			model.toggle,
			model.reloadPlugin,
			model.setup,
			model.configure,
			model.edit,
			model.revokeAuthorization,
			model.sharePlugin,
		],
	);

	return (
		<div className="relative flex h-full w-full flex-1 flex-col overflow-hidden">
			<input
				ref={skillFileInputRef}
				type="file"
				accept=".zip,.tar.gz,.tgz,application/zip,application/gzip,application/x-gzip"
				className="hidden"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) model.importSkillArchive(file);
				}}
			/>
			<input
				ref={pluginFileInputRef}
				type="file"
				accept=".astraviapkg,application/vnd.astravia.plugin+zip,.zip,application/zip"
				className="hidden"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) model.importPluginArchive(file);
				}}
			/>

			<div className="flex-1 overflow-y-auto pb-8 [scrollbar-gutter:stable]">
				<div className="sticky top-0 z-20 isolate px-8 pb-4">
					<div
						aria-hidden
						className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-background via-background/95 to-transparent"
					/>
					<motion.div
						className="mx-auto flex w-full max-w-4xl items-end justify-between gap-4"
						initial={{ opacity: 0, y: -8 }}
						animate={{ opacity: 1, y: 0 }}
						transition={{ duration: 0.5, ease: easeOut }}
					>
						<div className="min-w-0">
							<h1 className="bg-gradient-to-br from-foreground via-foreground to-foreground/70 bg-clip-text text-[26px] font-bold leading-tight tracking-tight text-transparent">
								{t("page.title")}
							</h1>
						</div>
						<div className="flex min-h-8 shrink-0 items-center gap-2">
							{model.batchUpdate.availableCount > 0 || model.batchUpdate.phase === "running" ? (
								<Button variant="secondary" size="sm" onClick={model.batchUpdate.show}>
									{model.batchUpdate.phase === "running" ? (
										<>
											<span aria-hidden className="icon-[solar--refresh-linear] h-3.5 w-3.5 animate-spin" />
											{t("updateAll.progress", {
												done: model.batchUpdate.finishedCount,
												total: model.batchUpdate.rows.length,
											})}
										</>
									) : (
										<>
											{t("updateAll.trigger")}
											<span className="tabular-nums text-amber-600 dark:text-amber-400">
												{model.batchUpdate.availableCount}
											</span>
										</>
									)}
								</Button>
							) : null}
							<Button variant="ghost" size="sm" onClick={() => setSourcesDialogOpen(true)}>
								<span className="icon-[mdi--github] h-3.5 w-3.5" />
								{t("sources.trigger")}
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={model.refreshing}
								onClick={model.refresh}
								aria-label={t("actions.refresh")}
								title={t("actions.refresh")}
							>
								<span
									className={`icon-[solar--refresh-linear] h-3.5 w-3.5 ${model.refreshing ? "animate-spin" : ""}`}
								/>
							</Button>
							<div data-tour="capabilities-scope">
								<SegmentedControl
									items={[
										{ key: "discover" as AbilityScope, label: t("scope.discover") },
										{ key: "mine" as AbilityScope, label: t("scope.mine") },
									]}
									value={model.scope}
									onChange={model.setScope}
								/>
							</div>
						</div>
					</motion.div>
				</div>
				<div className="px-8 pt-5">
					<div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
						{isPublic && <AbilitiesBanner icons={model.bannerIcons} />}

						<div data-tour="capabilities-search-add" className="flex flex-wrap items-center justify-between gap-3">
							<div className="flex min-w-0 flex-wrap items-center gap-2">
								<div className="relative w-56 shrink-0">
									<span className="icon-[solar--magnifer-linear] absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/40" />
									<Input
										type="text"
										placeholder={t("search.placeholder")}
										value={model.searchQuery}
										onChange={(event) => model.setSearchQuery(event.target.value)}
										className={cn(INPUT_FILL_CLASS, "pl-8 pr-3")}
									/>
								</div>
							</div>
							<div className="flex items-center gap-2">
								<AbilityFilterMenu
									filter={model.filter}
									counts={model.typeCounts}
									showProvenance={isPublic}
									onChange={model.setFilter}
								/>
								<AddAbilityMenu
									importing={model.importing}
									onInstallFromGitHub={() => setGitHubStageOpen(true)}
									onImportSkill={() => {
										model.setScope("mine");
										skillFileInputRef.current?.click();
									}}
									onImportPlugin={() => {
										model.setScope("mine");
										pluginFileInputRef.current?.click();
									}}
									onAddMcp={() => {
										model.setScope("mine");
										model.startAddManualMcp();
									}}
									onCreateSwarmSkill={() =>
										setSwarmStage({
											kind: "create",
											draft: { name: "", description: "", color: 0, body: "" },
										})
									}
								/>
							</div>
						</div>

						{model.errors.length > 0 && (
							<div className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground/70">
								<span className="icon-[solar--info-circle-linear] mt-0.5 h-3.5 w-3.5 shrink-0" />
								<span>{t("error.partial", { error: model.errors.join(" / ") })}</span>
							</div>
						)}
						<div data-tour="capabilities-list">
							{model.loading ? (
								<div className="flex min-h-52 flex-col items-center justify-center gap-2 text-muted-foreground/60">
									<span className="icon-[solar--refresh-linear] h-8 w-8 animate-spin" />
									<span className="text-[12px]">{t("loading")}</span>
								</div>
							) : model.items.length === 0 ? (
								<div className="flex min-h-52 flex-col items-center justify-center gap-3 rounded-xl border border-border/50 bg-card/30 text-center">
									<span className="icon-[solar--magic-stick-3-linear] h-10 w-10 text-muted-foreground/50" />
									<div>
										<p className="text-[13px] font-semibold text-foreground">
											{model.searchQuery || filtered
												? t("empty.noMatch")
												: isPublic
													? t("empty.discover")
													: t("empty.mine")}
										</p>
										<p className="mt-1 text-[11px] text-muted-foreground/60">
											{filtered
												? t("empty.filteredHint")
												: model.searchQuery
													? t("empty.noMatchHint")
													: t("empty.hint")}
										</p>
									</div>
									{filtered && (
										<Button variant="secondary" size="sm" onClick={() => model.setFilter(EMPTY_ABILITY_FILTER)}>
											{t("filter.reset")}
										</Button>
									)}
								</div>
							) : (
								<div className="flex flex-col gap-8">
									{model.groups.map((group) => (
										<section key={group.category} className="flex flex-col gap-2">
											{showGroupHeadings && (
												<div className="flex items-baseline gap-2 px-3">
													<h2 className="text-[13px] font-semibold text-foreground/90">{groupLabel(group)}</h2>
													<span className="text-[11px] tabular-nums text-muted-foreground/50">
														{group.items.length + (group.hiddenCount ?? 0)}
													</span>
													{group.category === ABILITY_GROUP_UNIVERSAL_SKILLS && (
														<span className="truncate font-mono text-[11px] text-muted-foreground/50">
															{UNIVERSAL_SKILLS_DIRECTORY}
														</span>
													)}
												</div>
											)}
											<div className="grid grid-cols-1 gap-x-3 gap-y-0.5 min-[800px]:grid-cols-2">
												{group.items.map((item) =>
													group.category === ABILITY_GROUP_SWARM_SKILLS && item.type === "skill" ? (
														<SwarmSkillCard
															key={item.id}
															item={item}
															onOpen={() => {
																if (item.skillProvenance?.kind === "provided") {
																	void navigate({ to: "/abilities", search: { detail: item.id } });
																	return;
																}
																setSwarmStage({ kind: "open", name: item.slug, builtin: item.isBuiltin });
															}}
														/>
													) : (
														<AbilityCard key={item.id} item={item} actions={cardActions} />
													),
												)}
											</div>

											{group.hiddenCount ? (
												<div className="flex justify-center pt-2">
													<Button variant="secondary" size="sm" onClick={model.loadMore}>
														{t("actions.loadMore", { remaining: group.hiddenCount })}
													</Button>
												</div>
											) : null}
										</section>
									))}
								</div>
							)}
						</div>
					</div>
				</div>
			</div>

			{model.batchUpdate.open ? <AbilityUpdatesStage model={model.batchUpdate} /> : null}
			<AbilityMcpDialogs mcp={model.mcp} />
			{gitHubStageOpen ? (
				<GitHubInstallStage
					onClose={() => setGitHubStageOpen(false)}
					onInstalled={() => void model.refreshLocalInstallState().catch(() => undefined)}
					onDone={() => {
						setGitHubStageOpen(false);
						// 装好的能力列在「我的」里。
						model.setScope("mine");
					}}
					onAddSource={model.addMarketplaceSource}
					onBuild={(request) => {
						setGitHubStageOpen(false);
						prefillGitHubBuildChat(conversationCwd, request);
						void navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(conversationCwd) } });
					}}
				/>
			) : null}
			{swarmStage && (
				<SwarmSkillStage
					target={swarmStage}
					onCopy={(draft) => setSwarmStage({ kind: "create", draft })}
					onChanged={model.refresh}
					onClose={() => setSwarmStage(null)}
				/>
			)}
			{sourcesDialogOpen && (
				<MarketplaceSourcesDialog
					sources={model.marketplaceSources}
					catalog={model.marketplaceCatalog}
					refreshing={model.refreshing}
					onRefresh={model.refreshMarketplaceSource}
					onAdd={async (input) => {
						await model.addMarketplaceSource(input);
						model.setScope("discover");
					}}
					onUpdate={model.updateMarketplaceSource}
					onRemove={model.removeMarketplaceSource}
					onClearCredential={model.clearMarketplaceSourceCredential}
					onClose={() => setSourcesDialogOpen(false)}
				/>
			)}
			<CapabilitiesTour />
		</div>
	);
}
