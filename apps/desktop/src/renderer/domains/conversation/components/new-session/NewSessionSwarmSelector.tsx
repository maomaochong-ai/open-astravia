import { SwarmSkillStage, type SwarmSkillStageTarget } from "@domains/abilities/components/swarm/SwarmSkillStage";
import { StagePickerListView, type StagePickerOptionView } from "@astravia-org/theme-ui/chat/StagePickerListView";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { PixelBee } from "@astravia-org/theme-ui/swarm";
import { Button } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { type KeyboardEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SWARM_UNAVAILABLE_REASON_KEYS, useSwarmAvailability } from "../../hooks/useSwarmAvailability";
import { focusInputEditor } from "../input-bar/editor/inputEditorHandle";
import { moveHighlight } from "./project-selector/project-selection";
import { matchesSwarmQuery } from "./swarm-choice";
import type { NewSessionSwarmModel } from "./useNewSessionSwarm";

const OFF_KEY = "";
const NEW_SWARM: SwarmSkillStageTarget = { kind: "create", draft: { name: "", description: "", color: 0, body: "" } };

/**
 * 「团队协作」舞台：这次会话用哪个蜂巢技能，或者不用。
 * 选中的蜂巢技能插入到草稿最前面（`/` 面板选的也是同一个记录）；搜索、键盘与右栏的新建与项目选择器同一套。
 */
export function NewSessionSwarmSelector({
	options,
	selected,
	off,
	onSelect,
	onOffChange,
	creating,
	onCreatingChange,
	open,
	onOpenChange,
}: NewSessionSwarmModel & {
	readonly open: boolean;
	readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const [query, setQuery] = useState("");
	const [highlightIndex, setHighlightIndex] = useState(-1);
	const chosen = useRef(false);
	const unavailable = useSwarmAvailability(undefined, open);

	const offRow = {
		name: OFF_KEY,
		label: t("newSession.swarmSelector.off"),
		description: t("newSession.swarmSelector.offDescription"),
		bee: null,
	};
	// 平时排第一；搜索时让位给搜到的蜂巢，免得按 ↓ 回车误选成「不使用」。
	const rows: readonly StagePickerOptionView[] = (query.trim() ? [...options, offRow] : [offRow, ...options])
		.filter((option) => matchesSwarmQuery(option, query))
		.map((option, index) => ({
			key: option.name,
			title: option.label,
			subtitle: option.description,
			...(option.bee
				? { leading: <PixelBee kind={option.bee.kind} color={option.bee.color} size={36} /> }
				: { icon: "icon-[solar--user-rounded-linear]" }),
			selected: option.name === OFF_KEY ? off : selected?.name === option.name,
			highlighted: index === highlightIndex,
			disabled: unavailable !== null,
		}));

	function handleOpenChange(next: boolean): void {
		onOpenChange(next);
		if (!next) {
			setQuery("");
			setHighlightIndex(-1);
		}
	}

	function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
		if (event.nativeEvent.isComposing) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const delta = event.key === "ArrowDown" ? 1 : -1;
			setHighlightIndex((current) => moveHighlight(current, delta, rows.length));
		} else if (event.key === "Enter") {
			event.preventDefault();
			const target = rows[highlightIndex] ?? (rows.length === 1 ? rows[0] : undefined);
			if (target && !target.disabled) choose(target.key);
		}
	}

	function choose(key: string | null): void {
		if (key === null) return;
		if (key === OFF_KEY) onOffChange(true);
		else onSelect(key);
		chosen.current = true;
		handleOpenChange(false);
	}

	return (
		<>
			<Dialog.Root open={open} onOpenChange={handleOpenChange}>
				<StageDialogContent
					closeLabel={t("newSession.swarmSelector.close")}
					onCloseAutoFocus={(event) => {
						if (!chosen.current) return;
						chosen.current = false;
						event.preventDefault();
						focusInputEditor();
					}}
					artwork={
						<StagePickerListView
							sections={[{ listLabel: t("newSession.swarmSelector.trigger"), options: rows }]}
							labels={{
								searchPlaceholder: t("newSession.swarmSelector.searchPlaceholder"),
								clear: t("newSession.swarmSelector.clear"),
								empty: t("newSession.swarmSelector.empty"),
							}}
							searchVisible
							query={query}
							clearVisible={selected !== null || off}
							onQueryChange={(next) => {
								setQuery(next);
								setHighlightIndex(-1);
							}}
							onSearchKeyDown={handleSearchKeyDown}
							onSelect={choose}
						/>
					}
				>
					<Dialog.Title className="text-[20px] font-semibold text-foreground">
						{t("newSession.swarmSelector.trigger")}
					</Dialog.Title>
					<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
						{t("newSession.swarmSelector.description")}
					</Dialog.Description>
					<Button
						variant="primary"
						className="mt-7 w-full"
						onClick={() => {
							handleOpenChange(false);
							onCreatingChange(true);
						}}
					>
						<span className="icon-[solar--add-circle-linear] h-4 w-4" aria-hidden />
						{t("newSession.swarmSelector.create")}
					</Button>
					{unavailable ? (
						<p className="mt-4 text-[13px] leading-relaxed text-foreground">
							{t(SWARM_UNAVAILABLE_REASON_KEYS[unavailable])}
						</p>
					) : null}
				</StageDialogContent>
			</Dialog.Root>
			{creating ? (
				<SwarmSkillStage
					target={NEW_SWARM}
					onCopy={() => undefined}
					onChanged={() => undefined}
					onClose={() => {
						onCreatingChange(false);
						handleOpenChange(true);
					}}
				/>
			) : null}
		</>
	);
}
