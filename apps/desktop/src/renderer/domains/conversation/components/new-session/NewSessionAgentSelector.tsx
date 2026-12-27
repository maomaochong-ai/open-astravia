import { teamMemberAvatarUrls, useAgentAvatarResolver } from "@shared/agent-teams/agent-avatar";
import { useLocalizedAgentTeamDocument } from "@shared/agent-teams/agent-team-localization";
import { BotAvatar } from "@shared/components/BotAvatar";
import { pixelBeeIconUrl, SWARM_COORDINATOR_COLOR } from "@shared/lib/pixel-bee-icon";
import { type AgentTeamDocument, listLibraryAgentProfiles } from "@astravia/agent-team";
import { cn } from "@shared/lib/utils";
import { StagePickerListView, type StagePickerOptionView } from "@astravia-org/theme-ui/chat/StagePickerListView";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { AvatarStackView } from "@astravia-org/theme-ui/shared/AvatarStackView";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadAgentTeamDocument } from "@shared/agent-teams/agent-team-directory";
import {
	agentTargetKey,
	filterTargetOptions,
	type NewSessionTargetKey,
	type NewSessionTargetOption,
	SWARM_TARGET_KEY,
	teamTargetKey,
} from "./target";

export interface NewSessionAgentSelectorProps {
	readonly selectedKey: NewSessionTargetKey | null;
	readonly onSelect: (targetKey: NewSessionTargetKey | null) => void;
	readonly onStartSwarm?: () => void;
	readonly className?: string;
}

const SEARCH_THRESHOLD = 5;

/**
 * 「切换专家」入口：未选时是 BotAvatar + 文案的 chip，选中后原地变成头像（团队是成员头像组、
 * 单个专家是它自己的头像）+ 名字，再次点击可换。点开是舞台浮层而不是下拉：团队与专家
 * 分两组单列竖排，搜索一次跨两组过滤。
 */
export function NewSessionAgentSelector({
	selectedKey,
	onSelect,
	onStartSwarm,
	className,
}: NewSessionAgentSelectorProps): JSX.Element {
	const { t } = useTranslation("chat");
	const [loadedDocument, setDocument] = useState<AgentTeamDocument>();
	const document = useLocalizedAgentTeamDocument(loadedDocument);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			setDocument(await loadAgentTeamDocument());
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setLoading(false);
		}
	}, []);

	const agentsById = useMemo(
		() => new Map(document?.agents.map((agent) => [agent.id, agent]) ?? []),
		[document?.agents],
	);
	useEffect(() => {
		void load();
	}, [load]);
	const resolveAvatar = useAgentAvatarResolver();
	const blueprintAvatars = useMemo(
		() => new Map(document?.agents.map((agent) => [agent.blueprintId, { avatarUrl: resolveAvatar(agent) }]) ?? []),
		[document?.agents, resolveAvatar],
	);

	const teamOptions = useMemo<readonly NewSessionTargetOption[]>(
		() =>
			(document?.teams ?? []).map((team) => ({
				targetKey: teamTargetKey(team.id),
				title: team.name,
				subtitle: t("newSession.agentSelector.memberCount", { count: team.members.length }),
				avatarUrls: teamMemberAvatarUrls(team, agentsById, blueprintAvatars),
				selected: selectedKey === teamTargetKey(team.id),
			})),
		[agentsById, blueprintAvatars, document?.teams, selectedKey, t],
	);
	// 只列专家库里的 Agent：团队 `copy` 绑定产生的 team scope 副本是团队私有的，
	// 摆进来会变成一堆同名影子条目。
	const agentOptions = useMemo<readonly NewSessionTargetOption[]>(
		() =>
			(document ? listLibraryAgentProfiles(document) : []).map((agent) => ({
				targetKey: agentTargetKey(agent.id),
				title: agent.name,
				...(agent.description ? { subtitle: agent.description } : {}),
				avatarUrls: [resolveAvatar(agent)],
				selected: selectedKey === agentTargetKey(agent.id),
			})),
		[document, resolveAvatar, selectedKey],
	);
	const visibleTeams = useMemo(() => filterTargetOptions(teamOptions, query), [teamOptions, query]);
	const visibleAgents = useMemo(() => filterTargetOptions(agentOptions, query), [agentOptions, query]);
	const swarmOption: NewSessionTargetOption = {
		targetKey: SWARM_TARGET_KEY,
		title: t("newSession.agentSelector.swarm"),
		subtitle: t("newSession.agentSelector.swarmSubtitle"),
		avatarUrls: [pixelBeeIconUrl("queen", SWARM_COORDINATOR_COLOR)],
		selected: false,
	};
	const visibleSwarm = useMemo(
		() => (filterTargetOptions([swarmOption], query).length > 0 ? [swarmOption] : []),
		[query, swarmOption],
	);
	const selectedOption = [...teamOptions, ...agentOptions].find((option) => option.targetKey === selectedKey);
	const searchVisible = teamOptions.length + agentOptions.length > SEARCH_THRESHOLD;

	const handleOpenChange = useCallback((next: boolean) => {
		setOpen(next);
		if (!next) setQuery("");
	}, []);
	const handleSelect = useCallback(
		(next: string | null) => {
			if (next === SWARM_TARGET_KEY) {
				handleOpenChange(false);
				onStartSwarm?.();
				return;
			}
			onSelect(next as NewSessionTargetKey | null);
			handleOpenChange(false);
		},
		[handleOpenChange, onSelect, onStartSwarm],
	);

	const triggerLabel = selectedOption
		? t("newSession.agentSelector.switchTitle")
		: t("newSession.agentSelector.pickTitle");

	return (
		<DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
			{/* BotAvatar 自身是 <button>，套在 button 触发器里会被 HTML 解析器提前闭合，
			    因此这里用 asChild + div 手写键盘行为。 */}
			<DialogPrimitive.Trigger asChild>
				<div
					role="button"
					tabIndex={0}
					aria-label={triggerLabel}
					title={selectedOption?.title ?? triggerLabel}
					className={cn(
						"no-drag flex h-7 max-w-[16rem] min-w-0 cursor-pointer items-center gap-1.5 rounded-lg bg-muted px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground dark:bg-card dark:data-[state=open]:bg-accent",
						className,
					)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						handleOpenChange(true);
					}}
				>
					{selectedOption?.avatarUrls?.length ? (
						<AvatarStackView avatarUrls={selectedOption.avatarUrls} />
					) : (
						<BotAvatar size="sm" className="pointer-events-none -ml-1" />
					)}
					<span className="min-w-0 truncate">{selectedOption?.title ?? t("newSession.agentSelector.pick")}</span>
					<span className="icon-[solar--arrow-right-up-linear] h-3 w-3 shrink-0 opacity-70" aria-hidden />
				</div>
			</DialogPrimitive.Trigger>
			<StageDialogContent
				closeLabel={t("newSession.agentSelector.close")}
				onOpenAutoFocus={(event) => {
					// 有搜索框时让它接住焦点，方便直接打字；没有时不要把焦点环落在第一张卡片上。
					if (!searchVisible) event.preventDefault();
				}}
				artwork={
					<>
						<DialogPrimitive.Title className="sr-only">{t("newSession.agentSelector.pick")}</DialogPrimitive.Title>
						<DialogPrimitive.Description className="sr-only">{triggerLabel}</DialogPrimitive.Description>
						<StagePickerListView
							status={loading ? "loading" : error ? "error" : "ready"}
							sections={[
								{ label: t("newSession.agentSelector.groupTeams"), options: visibleTeams.map(toStageOption) },
								{ label: t("newSession.agentSelector.groupAgents"), options: visibleAgents.map(toStageOption) },
								{ label: t("newSession.agentSelector.groupSwarm"), options: visibleSwarm.map(toStageOption) },
							]}
							labels={{
								searchPlaceholder: t("newSession.agentSelector.searchPlaceholder"),
								clear: t("newSession.agentSelector.clear"),
								empty: t("newSession.agentSelector.empty"),
								loading: t("newSession.agentSelector.loading"),
								error: t("newSession.agentSelector.error"),
								retry: t("newSession.agentSelector.retry"),
							}}
							searchVisible={searchVisible}
							query={query}
							clearVisible={selectedKey !== null}
							onQueryChange={setQuery}
							onSelect={handleSelect}
							onRetry={() => void load()}
						/>
					</>
				}
			/>
		</DialogPrimitive.Root>
	);
}

function toStageOption(option: NewSessionTargetOption): StagePickerOptionView {
	return {
		key: option.targetKey,
		title: option.title,
		selected: option.selected,
		...(option.subtitle ? { subtitle: option.subtitle } : {}),
		...(option.avatarUrls ? { avatarUrls: option.avatarUrls } : {}),
	};
}
