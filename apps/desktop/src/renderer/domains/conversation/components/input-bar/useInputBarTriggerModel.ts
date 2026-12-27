import type { SkillInfo } from "@preload/api";
import { useEffectiveShortcut } from "@shared/hooks/useShortcuts";
import { recordInputFilesAdded } from "@shared/lib/app-monitor-events";
import { isImagePath } from "@shared/lib/input-tokens";
import { perfSendBegin, perfSendMark } from "@shared/lib/perf-send";
import { matchesShortcut } from "@shared/lib/platform";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AtPanelItem, AtPanelSelection } from "../AtPanel";
import { PANEL_REVEAL_MS } from "../command-panel/constants";
import {
	type ConnectorTokenInput,
	focusInputEditor,
	insertConnectorToken,
	insertFileToken,
	insertImageToken,
	insertSkillToken,
} from "./editor/inputEditorHandle";
import type { TriggerMatch } from "./editor/tokens/trigger";
import type { SendInteractionContext } from "./types";
import { useInputBarPanelModel } from "./useInputBarPanelModel";

async function readFileSize(path: string, isDirectory: boolean): Promise<number | undefined> {
	if (isDirectory) return undefined;
	const stat = await window.astravia.fs.stat(path).catch(() => null);
	return stat && stat.size > 0 ? stat.size : undefined;
}

export function useInputBarTriggerModel({
	hasSession,
	isStreaming,
	isEmpty,
	canSend,
	firstSuggestion,
	activeSession,
	focusInputRequest,
	activityWorkspaceId,
	attentionDrawerTabId,
	onExpandedChange,
	onSend,
	onAbort,
	onAtItemSelect,
}: {
	hasSession: boolean;
	isStreaming: boolean;
	isEmpty: boolean;
	canSend: boolean;
	firstSuggestion?: string;
	activeSession: { cwd: string; runtimeId: string } | null;
	focusInputRequest: number;
	activityWorkspaceId?: string;
	attentionDrawerTabId?: string | null;
	onExpandedChange?: (expanded: boolean) => void;
	onSend: (overrideText?: string, context?: SendInteractionContext) => Promise<void>;
	onAbort: () => Promise<void>;
	/** Handles connector supplied @ candidates while keeping file handling shared. */
	onAtItemSelect?: (item: AtPanelItem) => void;
}) {
	const steerShortcut = useEffectiveShortcut("steer-message");
	// Lexical dispatches KEY_ENTER through its command pipeline. A browser/IME
	// replay can deliver the same KeyboardEvent more than once; consume an event
	// identity only once so Ctrl+Enter cannot create duplicate Team requests.
	const handledEnterEvents = useRef(new WeakSet<KeyboardEvent>());
	const [isFocused, setIsFocused] = useState(false);
	const [trigger, setTrigger] = useState<TriggerMatch | null>(null);
	const dismissedTriggerRef = useRef<string | null>(null);
	const { drawerActiveTab, setDrawerActiveTab, openTodoPanel } = useInputBarPanelModel(
		activeSession,
		activityWorkspaceId,
		attentionDrawerTabId,
	);

	const slashOpen = trigger?.kind === "slash" && dismissedTriggerRef.current !== `/${trigger.query}`;
	const atOpen = trigger?.kind === "at" && dismissedTriggerRef.current !== `@${trigger.query}`;
	const slashFilter = trigger?.kind === "slash" ? `/${trigger.query}` : "";
	const atFilter = trigger?.kind === "at" ? `@${trigger.query}` : "";
	const [slashVisible, setSlashVisible] = useState(false);

	useEffect(() => onExpandedChange?.(slashOpen), [onExpandedChange, slashOpen]);
	useEffect(() => {
		if (slashOpen) {
			setSlashVisible(true);
			return;
		}
		const timer = window.setTimeout(() => setSlashVisible(false), PANEL_REVEAL_MS);
		return () => window.clearTimeout(timer);
	}, [slashOpen]);
	useEffect(() => {
		if (hasSession && !isStreaming) focusInputEditor();
	}, [hasSession, isStreaming]);
	useEffect(() => {
		if (focusInputRequest > 0) focusInputEditor();
	}, [focusInputRequest]);

	const handleSend = useCallback(() => {
		const interactionId = perfSendBegin("send-button");
		void onSend(undefined, { interactionId, streamingBehavior: "followUp" });
		perfSendMark("handler-return", interactionId);
	}, [onSend]);
	// 引导会话：消息直接注入当前回合（steer），不排队、不中断正在跑的回答。
	const handleGuide = useCallback(() => {
		const interactionId = perfSendBegin("guide-button");
		void onSend(undefined, { interactionId, streamingBehavior: "steer" });
		perfSendMark("handler-return", interactionId);
	}, [onSend]);
	const handleAbort = useCallback(async () => {
		try {
			await onAbort();
		} catch (error) {
			console.error("[useInputBarTriggerModel] abort failed", error);
			throw error;
		}
	}, [onAbort]);
	const handleEnter = useCallback(
		(event?: KeyboardEvent): boolean => {
			if (event?.repeat) return true;
			if (event) {
				if (handledEnterEvents.current.has(event)) return true;
				handledEnterEvents.current.add(event);
			}
			const streamingBehavior = event && matchesShortcut(event, steerShortcut) ? "steer" : "followUp";
			if (canSend) {
				const interactionId = perfSendBegin("enter");
				void onSend(undefined, { interactionId, streamingBehavior });
				perfSendMark("handler-return", interactionId);
				return true;
			}
			if (isStreaming && hasSession && !isEmpty) {
				void onSend(undefined, { streamingBehavior });
				return true;
			}
			if (hasSession && !isStreaming && isEmpty && firstSuggestion) {
				const interactionId = perfSendBegin("suggestion-enter");
				void onSend(firstSuggestion, { interactionId });
				perfSendMark("handler-return", interactionId);
				return true;
			}
			return false;
		},
		[canSend, firstSuggestion, hasSession, isEmpty, isStreaming, onSend, steerShortcut],
	);

	const handleTriggerChange = useCallback((next: TriggerMatch | null) => {
		setTrigger(next);
		const key = next ? `${next.kind === "slash" ? "/" : "@"}${next.query}` : null;
		// 重新敲出「空的触发符」（如刚输入第一个 `/`）时，无论之前是不是被 dismiss 过，
		// 都视为一次新的打开：否则点过「添加」按钮又关掉后，在编辑器里输入第一个 `/`
		// 会被旧的 dismissed 记录挡住，要再敲一个字符才出现——「按两次斜杠」的来源。
		const isFreshEmptyTrigger = next !== null && next.query === "" && dismissedTriggerRef.current === key;
		if (isFreshEmptyTrigger || (dismissedTriggerRef.current !== null && dismissedTriggerRef.current !== key)) {
			dismissedTriggerRef.current = null;
		}
	}, []);
	const dismissTrigger = useCallback(() => {
		if (!trigger) return;
		dismissedTriggerRef.current = `${trigger.kind === "slash" ? "/" : "@"}${trigger.query}`;
		setTrigger(null);
	}, [trigger]);
	const handleSlashSelect = useCallback((skill: SkillInfo, icon?: string) => {
		insertSkillToken(skill.name, skill.alias, icon, { replaceTrigger: true });
		setTrigger(null);
		focusInputEditor();
	}, []);
	const handleConnectorSelect = useCallback((connector: ConnectorTokenInput) => {
		insertConnectorToken(connector, { replaceTrigger: true });
		setTrigger(null);
		focusInputEditor();
	}, []);
	const handleAtSelect = useCallback(
		async (selection: AtPanelSelection) => {
			if (!("path" in selection)) {
				onAtItemSelect?.(selection);
				setTrigger(null);
				focusInputEditor();
				return;
			}
			const file = selection;
			if (isImagePath(file.path)) insertImageToken(file.path, { replaceTrigger: true });
			else insertFileToken(file.path, file.isDirectory, { replaceTrigger: true });
			setTrigger(null);
			const sizeBytes = await readFileSize(file.path, file.isDirectory);
			recordInputFilesAdded("at-panel", [
				{
					path: file.path,
					name: file.name,
					isDirectory: file.isDirectory,
					...(sizeBytes === undefined ? {} : { sizeBytes }),
				},
			]);
			focusInputEditor();
		},
		[onAtItemSelect],
	);
	const handlePlusClick = useCallback(() => {
		if (!hasSession) return;
		setTrigger((prev) => (prev?.kind === "slash" ? null : { kind: "slash", query: "", length: 0 }));
		dismissedTriggerRef.current = null;
		// The trigger button receives the click, so the editor would otherwise stay blurred
		// and the next `/` or search text would never reach Lexical.
		focusInputEditor();
	}, [hasSession]);

	return {
		atFilter,
		atOpen,
		drawerActiveTab,
		handleAbort,
		handleAtClose: dismissTrigger,
		handleAtSelect,
		handleConnectorSelect,
		handleEnter,
		handlePlusClick,
		handleGuide,
		handleSend,
		handleSlashClose: dismissTrigger,
		handleSlashSelect,
		handleTriggerChange,
		isFocused,
		openTodoPanel,
		setDrawerActiveTab,
		setIsFocused,
		slashFilter,
		slashOpen,
		slashVisible,
	};
}
