import { ModelSelectorView } from "@astravia-org/theme-ui/chat/ModelSelectorView";
import type { ModelSelectorTargets } from "@astravia-org/theme-ui/chat";
import { useSetAtom } from "jotai";
import { modelSupportsImagesAtom, selectedModelAtom } from "@shared/store/atoms";
import { useTeamMemberModels } from "@shared/agent-teams/useTeamMemberModels";
import { agentAvatarUrl } from "@shared/agent-teams/agent-avatar";
import { fallbackOptionFromKey, useModelPickerModel } from "@shared/components/ModelSelect/useModelPickerModel";
import { resolveReasoning } from "@shared/components/ModelSelect/resolveReasoning";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { resolveTeamMemberModel } from "../../../../../shared/agent-team-member-model";
import { ExecutionModeSelector } from "../../components/ExecutionModeSelector";
import { ModelSettingsButton } from "../../components/ModelSettingsButton";
import { useModelMenuFooter } from "../../components/input-bar/model-menu-footer-context";
import { persistSelectedModel } from "../../hooks/useModelSelectorModel";
import type { TeamChatActions, TeamComposerViewModel } from "./teamChatModel";

const DEFAULT_TARGET = "default";

/**
 * 团队会话输入栏的模型选择器：与单专家会话同一个 ModelSelectorView，
 * 只在左边多一栏「给谁选」——会话默认与各成员。
 * 成员的设置属于团队（所有会话生效）；会话默认只属于当前会话。
 */
export function TeamModelSelector({
	model,
	actions,
}: {
	readonly model: TeamComposerViewModel;
	readonly actions: Pick<TeamChatActions, "selectModel" | "selectReasoning">;
}): JSX.Element {
	const { t } = useTranslation(["agent-teams", "common"]);
	// 输入栏把沙箱权限交给模型菜单的底栏，与单专家会话同一处。
	const executionMode = useModelMenuFooter();
	const { state, select, reload } = useTeamMemberModels(model.teamId);
	const preferences = state?.models;
	const [open, setOpen] = useState(false);
	const [targetId, setTargetId] = useState(DEFAULT_TARGET);
	const member = model.members.find((candidate) => candidate.id === targetId);
	const pinned = member ? preferences?.[member.id] : undefined;
	const memberBusy = !preferences || Boolean(state?.saving || state?.loading);

	const rememberModel = useSetAtom(selectedModelAtom);
	const setSupportsImages = useSetAtom(modelSupportsImagesAtom);
	const [defaultSaving, setDefaultSaving] = useState(false);
	const [defaultError, setDefaultError] = useState<string>();
	const savingRef = useRef(false);
	// 保存是串行的：连点两个成员时，第二个请求要等第一个写完，否则后写的那份会拿旧快照。
	const updateDefault = useCallback(async (update: () => Promise<void>) => {
		if (savingRef.current) return;
		savingRef.current = true;
		setDefaultSaving(true);
		setDefaultError(undefined);
		try {
			await update();
		} catch (cause) {
			setDefaultError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			savingRef.current = false;
			setDefaultSaving(false);
		}
	}, []);
	const selectDefault = useCallback(
		(key: string, reasoning: string | undefined) =>
			updateDefault(async () => {
				await actions.selectModel(key, reasoning);
				rememberModel(key);
				persistSelectedModel(key);
			}),
		[actions, rememberModel, updateDefault],
	);

	const picker = useModelPickerModel({
		value: member ? (pinned?.modelKey ?? null) : model.modelKey,
		onChange: (key, option) => {
			const reasoning = resolveReasoning(option)?.default;
			if (!member) {
				if (key) void selectDefault(key, reasoning);
				return;
			}
			if (memberBusy) return;
			void select(member.id, key ? { modelKey: key, reasoning } : null);
		},
		reasoning: {
			value: member ? pinned?.reasoning : model.reasoning,
			onChange: (level) => {
				if (!member) return void updateDefault(() => actions.selectReasoning(level));
				if (pinned && !memberBusy) void select(member.id, { modelKey: pinned.modelKey, reasoning: level });
			},
		},
		emptyOption: member ? { label: t("settings.memberModelInherit") } : undefined,
	});
	const { options, globalDefaultKey } = picker;
	const optionFor = (key?: string | null) => (key ? options.find((option) => option.key === key) : undefined);
	const nameFor = (key?: string | null) => optionFor(key)?.displayName ?? key ?? t("common:modelSelect.placeholder");
	const iconFor = (key?: string | null) => {
		if (!key) return undefined;
		const provider = (optionFor(key) ?? fallbackOptionFromKey(key)).provider;
		return picker.viewProps.groups.find((group) => group.provider === provider)?.icon;
	};
	const unavailable = (key?: string | null) => Boolean(key && options.length > 0 && !optionFor(key));
	const levelLabel = (level: string) => t(`common:modelSelect.reasoningLevel.${level}`, { defaultValue: level });
	const effectiveLevel = (key: string | undefined, value: string | undefined) => {
		const resolved = resolveReasoning(optionFor(key));
		return resolved ? (value ?? resolved.default) : undefined;
	};
	const describe = (key: string | undefined, level: string | undefined) =>
		[nameFor(key), level ? levelLabel(level) : undefined].filter(Boolean).join(" · ");

	const catalogOption = optionFor(model.modelKey);
	useEffect(() => {
		if (options.length > 0) setSupportsImages(catalogOption?.supportsImage ?? false);
	}, [options.length, catalogOption, setSupportsImages]);

	// 本会话还没有模型时跟随全局默认，与单专家会话同一行为；同一会话只做一次。
	const initializedRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (model.modelKey || !globalDefaultKey) return;
		const identity = `${model.teamId}:${model.activeSessionId ?? "new"}:${globalDefaultKey}`;
		if (initializedRef.current === identity) return;
		initializedRef.current = identity;
		const option = options.find((candidate) => candidate.key === globalDefaultKey);
		void selectDefault(globalDefaultKey, resolveReasoning(option)?.default);
	}, [globalDefaultKey, model.activeSessionId, model.modelKey, model.teamId, options, selectDefault]);

	const defaultLevel = effectiveLevel(model.modelKey ?? undefined, model.reasoning);
	const followingCount = model.members.filter((candidate) => !preferences?.[candidate.id]).length;
	const effectiveKeys = new Set(
		model.members.map(
			(candidate) =>
				resolveTeamMemberModel({
					preference: preferences?.[candidate.id],
					agentProfileId: preferences?.[candidate.id]?.agentProfileId,
					sessionModelKey: model.modelKey ?? undefined,
					sessionReasoning: model.reasoning,
				}).modelKey,
		),
	);
	const sharedKey =
		effectiveKeys.size === 0 ? model.modelKey : effectiveKeys.size === 1 ? [...effectiveKeys][0] : undefined;
	const customized = model.members.length > followingCount;
	const trigger = !preferences
		? { label: t("common:modelSelect.placeholder") }
		: customized
			? { label: t("models.configured"), icon: iconFor(sharedKey) }
			: {
					label: nameFor(model.modelKey),
					icon: iconFor(model.modelKey),
					reasoningLabel: defaultLevel ? levelLabel(defaultLevel) : undefined,
				};

	const targets: ModelSelectorTargets = {
		label: t("models.title"),
		activeId: member ? member.id : DEFAULT_TARGET,
		onSelect: setTargetId,
		sections: [
			{
				id: DEFAULT_TARGET,
				items: [
					{
						id: DEFAULT_TARGET,
						label: t("models.default"),
						detail: describe(model.modelKey ?? undefined, defaultLevel),
						icon: iconFor(model.modelKey),
						warning: unavailable(model.modelKey),
					},
				],
			},
			{
				id: "members",
				label: t("models.members"),
				items: model.members.map((candidate) => {
					const preference = preferences?.[candidate.id];
					return {
						id: candidate.id,
						label: candidate.name || `@${candidate.handle}`,
						avatar: agentAvatarUrl(candidate),
						detail: preference
							? describe(preference.modelKey, effectiveLevel(preference.modelKey, preference.reasoning))
							: t("settings.memberModelInherit"),
						warning: unavailable(preference?.modelKey),
						disabled: !preferences,
					};
				}),
			},
		],
	};

	const handleOpenChange = (next: boolean): void => {
		setOpen(next);
		// 收起时把「给谁选」放回会话默认，下次打开看到的是它。
		if (!next) setTargetId(DEFAULT_TARGET);
		picker.viewProps.onOpenChange?.(next);
	};

	const activeKey = member ? pinned?.modelKey : model.modelKey;
	const error = state?.error
		? t("models.loadOrSaveError", { error: state.error })
		: (defaultError ?? (unavailable(activeKey) ? t("models.unavailable", { model: nameFor(activeKey) }) : undefined));
	const status = error
		? undefined
		: state?.loading
			? t("models.loading")
			: state?.saving || defaultSaving
				? t("models.saving")
				: member
					? t("models.memberScopeHint")
					: t("models.defaultHint", { count: followingCount });

	return (
		<ModelSelectorView
			{...picker.viewProps}
			// 跟随默认的成员没有自己的模型：第二栏落在默认模型的供应商上，方便改成单独指定。
			selectedOption={
				picker.viewProps.selectedOption ?? (member && model.modelKey ? (optionFor(model.modelKey) ?? null) : null)
			}
			open={open}
			onOpenChange={handleOpenChange}
			keepOpenOnSelect
			targets={targets}
			trigger={trigger}
			footerStart={
				error ? (
					<span role="alert" title={error} className="truncate text-[11px] text-destructive">
						{error}
					</span>
				) : (
					<span role="status" title={status} className="truncate text-[11px] text-muted-foreground">
						{status}
					</span>
				)
			}
			footerEnd={
				<span className="flex shrink-0 items-center gap-1">
					{state?.error ? (
						<button
							type="button"
							onClick={() => void reload()}
							className="rounded-md px-2 py-0.5 text-[11px] text-foreground transition-colors hover:bg-muted"
						>
							{t("models.retry")}
						</button>
					) : null}
					{executionMode ? (
						<ExecutionModeSelector
							model={{ ...executionMode, showLabel: true, contentAlign: "end", className: "ml-0" }}
						/>
					) : null}
					{/* 与单会话同一个齿轮：低频的「改模型设置」和「用哪个模型」属于同一次决策。 */}
					<ModelSettingsButton onBeforeNavigate={() => handleOpenChange(false)} />
				</span>
			}
		/>
	);
}
