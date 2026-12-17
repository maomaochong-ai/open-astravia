import { usePromptAttachment, useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPluginCtx } from "../plugin-context";
import type { DesignSession } from "../astravia-design/design-session";
import type { AstraviaDesignFrameEntry } from "../astravia-design/manifest-types";
import type { CanvasSelection } from "./DesignCanvas";
import {
	buildDesignSelectionLabels,
	createDesignSelectionPromptAttachment,
	DESIGN_SELECTION_PROMPT_ATTACHMENT_ID,
	designSelectionSignature,
	isCurrentDesignSelectionPromptAttachment,
} from "./selection-prompt-context";

interface Options {
	session: DesignSession;
	cwd: string | null;
	selection: CanvasSelection;
	/** Selected frames in canvas order. */
	frames: readonly AstraviaDesignFrameEntry[];
	/** False when the canvas is hidden (other tab / interaction mode) or read-only peeking history. */
	active: boolean;
	/** Called when the user removes the canvas selection capsule from the chat input bar. */
	onClearSelection(): void;
}

/**
 * 把画布当前选中态实时、轻量地同步到左侧会话输入框（`lifecycle: "sticky"`）。
 *
 * - 只要画布可见且同工作区有选中的画框或元素，输入框就保持对应附件，发送时以那一刻右侧选中的状态为准。
 * - 与画布上的追问徽标（`SelectionAskBadge`）并存；画布内提交备注会清空选中，附件随之同步清掉。
 * - 用户主动点输入框胶囊的关闭按钮时，同步清空右侧画布选中，保证左右状态单一事实源一致。
 */
export function useSelectionPromptAttachment({
	session,
	cwd,
	selection,
	frames,
	active,
	onClearSelection,
}: Options): void {
	const { t } = useTranslation();
	const promptAttachment = usePromptAttachment();
	const [conversationCwd, setConversationCwd] = useState<string | null>(null);

	useEffect(() => {
		const handle = getPluginCtx().conversation.on((event) => {
			if (event.type !== "conversation-changed") return;
			const nextCwd = event.conversation.cwd ?? null;
			setConversationCwd((current) => (current === nextCwd ? current : nextCwd));
		});
		return () => handle.dispose();
	}, []);

	const otherWorkspace = conversationCwd !== null && cwd !== null && conversationCwd !== cwd;
	const element = selection?.kind === "dom" ? { frameId: selection.frameId, payload: selection.payload } : null;
	const signature =
		active && !otherWorkspace && frames.length > 0
			? designSelectionSignature(
					frames.map((frame) => frame.id),
					element ? { frameId: element.frameId, domPath: element.payload.domPath } : null,
				)
			: "";

	/**
	 * 包含画框元数据与元素关键字段的稳定键，避免每次渲染重建 attachment 对象引发无效写入。
	 */
	const contentKey = useMemo(() => {
		if (!signature) return "";
		const framesPart = frames
			.map((frame) => `${frame.id}:${frame.title}:${frame.file}:${frame.width}x${frame.height}`)
			.join("|");
		const elementPart = element
			? [
					element.frameId,
					element.payload.tag,
					element.payload.domPath,
					element.payload.source ?? "",
					element.payload.classes,
					element.payload.text,
					Math.round(element.payload.rect.width),
					Math.round(element.payload.rect.height),
				].join("\u0001")
			: "";
		return `${session.astraviaDesignPath}\u0000${session.dirPath}\u0000${framesPart}\u0000${elementPart}`;
	}, [element, frames, session.dirPath, session.astraviaDesignPath, signature]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: contentKey 完整覆盖 session、frames 与 element 的全部内容字段
	const desiredAttachment = useMemo(() => {
		if (!contentKey) return null;
		const { label, labels } = buildDesignSelectionLabels({
			frames,
			element,
			formatElement: (tag, name) => t("canvas.attach.element", { tag, name }),
			formatFrames: (count) => t("canvas.attach.frames", { count }),
		});
		return createDesignSelectionPromptAttachment({
			astraviaDesignPath: session.astraviaDesignPath,
			dirPath: session.dirPath,
			frames,
			element,
			label,
			labels,
		});
	}, [contentKey, t]);

	const promptAttachmentRef = useRef(promptAttachment);
	promptAttachmentRef.current = promptAttachment;
	const onClearSelectionRef = useRef(onClearSelection);
	onClearSelectionRef.current = onClearSelection;

	const observedAttachedSignatureRef = useRef<string | null>(null);
	const lastObservedSignatureRef = useRef<string>("");

	useEffect(() => {
		const ui = getPluginCtx().ui;
		const selectionChanged = lastObservedSignatureRef.current !== signature;
		lastObservedSignatureRef.current = signature;
		if (selectionChanged) {
			observedAttachedSignatureRef.current = null;
		}

		if (!desiredAttachment) {
			if (promptAttachment?.id === DESIGN_SELECTION_PROMPT_ATTACHMENT_ID) {
				ui.setPromptAttachment(null);
			}
			observedAttachedSignatureRef.current = null;
			return;
		}

		// 其他插件（或本插件的新会话风格库）在选中未变时挂了自己的附件：让开，不覆写。
		// 若用户随后在画布上新点了别的元素/画框（selectionChanged），再接管回来。
		if (promptAttachment && promptAttachment.id !== DESIGN_SELECTION_PROMPT_ATTACHMENT_ID) {
			if (!selectionChanged) {
				observedAttachedSignatureRef.current = null;
				return;
			}
		}

		// 只有在宿主侧已经实际生效过本次附件，且选中未变时又被清为 null，才认定是用户在左侧输入框点了关闭按钮。
		// 同步清空右侧画布选中，保持「输入框附件完全跟随右侧画布选中」的单一事实源。
		if (!promptAttachment && !selectionChanged && observedAttachedSignatureRef.current === signature) {
			observedAttachedSignatureRef.current = null;
			onClearSelectionRef.current();
			return;
		}

		if (isCurrentDesignSelectionPromptAttachment(promptAttachment, desiredAttachment)) {
			observedAttachedSignatureRef.current = signature;
			return;
		}

		ui.setPromptAttachment(desiredAttachment);
	}, [desiredAttachment, promptAttachment, signature]);

	// 画布卸载（关闭画布、切换设计文档）时只清理本功能挂上的附件，不误伤同插件的新会话风格附件。
	useEffect(
		() => () => {
			if (promptAttachmentRef.current?.id === DESIGN_SELECTION_PROMPT_ATTACHMENT_ID) {
				getPluginCtx().ui.setPromptAttachment(null);
			}
		},
		[],
	);
}
