import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
	parseInputSegments,
	serializeInputSegments,
	segmentsToText,
	toTokenPath,
	type InputSegment,
} from "@shared/lib/input-tokens";
import { useCallback, useEffect, useRef } from "react";
import { $applySegments, $readSegments } from "../tokens/segments";

const CONTROLLED_SYNC_TAG = "input-editor-controlled-sync";

function inputSegmentsEqual(left: readonly InputSegment[], right: readonly InputSegment[]): boolean {
	if (left.length !== right.length) return false;
	return left.every((segment, index) => {
		const candidate = right[index];
		if (!candidate || segment.kind !== candidate.kind) return false;
		switch (segment.kind) {
			case "text":
				return candidate.kind === "text" && segment.text === candidate.text;
			case "member":
				return (
					candidate.kind === "member" &&
					segment.memberId === candidate.memberId &&
					segment.handle === candidate.handle &&
					segment.label === candidate.label &&
					segment.avatar === candidate.avatar &&
					segment.meta === candidate.meta
				);
			case "skill":
				return (
					candidate.kind === segment.kind &&
					segment.name === candidate.name &&
					segment.alias === candidate.alias &&
					segment.icon === candidate.icon
				);
			case "connector":
				return (
					candidate.kind === "connector" &&
					segment.name === candidate.name &&
					segment.tool === candidate.tool &&
					segment.label === candidate.label &&
					segment.iconUrl === candidate.iconUrl
				);
			case "file":
				return (
					candidate.kind === "file" &&
					toTokenPath(segment.path) === toTokenPath(candidate.path) &&
					Boolean(segment.isDirectory) === Boolean(candidate.isDirectory)
				);
			case "image":
				return candidate.kind === "image" && toTokenPath(segment.path) === toTokenPath(candidate.path);
		}
	});
}

/** Token-aware controlled projection used by non-default conversation connectors. */
export function ControlledValueBridgePlugin({
	value,
	segments,
	onValueChange,
}: {
	readonly value: string;
	readonly segments?: readonly InputSegment[];
	readonly onValueChange: (value: string, segments?: readonly InputSegment[]) => void;
}): null {
	const [editor] = useLexicalComposerContext();
	const projectedValueRef = useRef(value);
	const latestValueRef = useRef(value);
	const latestSegmentsRef = useRef(segments);
	const onValueChangeRef = useRef(onValueChange);
	const composingRef = useRef(false);
	/** 组合输入期间外部 props 变了（例如切换草稿）：组合结束后再回写，不能中途打断 IME。 */
	const pendingExternalRef = useRef(false);
	const compositionTimerRef = useRef<number | null>(null);
	const lastSyncedValueRef = useRef(value);
	const lastSyncedSegmentsRef = useRef(segments ?? parseInputSegments(value).segments);

	latestValueRef.current = value;
	latestSegmentsRef.current = segments;
	onValueChangeRef.current = onValueChange;

	const emitFromEditor = useCallback(() => {
		const nextSegments = editor.getEditorState().read(() => $readSegments());
		const next = serializeInputSegments(nextSegments).text;
		if (next === projectedValueRef.current) return;
		projectedValueRef.current = next;
		onValueChangeRef.current(next, nextSegments);
	}, [editor]);

	const syncFromProps = useCallback(() => {
		const externalValue = latestValueRef.current;
		const projectedSegments = latestSegmentsRef.current ?? parseInputSegments(externalValue).segments;
		projectedValueRef.current = externalValue;
		lastSyncedValueRef.current = externalValue;
		lastSyncedSegmentsRef.current = projectedSegments;
		const currentSegments = editor.getEditorState().read(() => $readSegments());
		if (segmentsToText(currentSegments) === externalValue && inputSegmentsEqual(currentSegments, projectedSegments)) return;
		editor.update(() => $applySegments(projectedSegments), { tag: CONTROLLED_SYNC_TAG });
	}, [editor]);

	const emitFromEditorRef = useRef(emitFromEditor);
	const syncFromPropsRef = useRef(syncFromProps);
	emitFromEditorRef.current = emitFromEditor;
	syncFromPropsRef.current = syncFromProps;

	useEffect(
		() =>
			editor.registerUpdateListener(({ editorState, tags }) => {
				if (tags.has(CONTROLLED_SYNC_TAG)) return;
				// IME 组合文本由 Lexical 自己维护；组合期间把中间态发给父级会让受控 diff
				// 回写整个文档并把选区打回开头，中文/日文输入会乱跳或丢字。
				if (editor.isComposing() || composingRef.current) return;
				const segments = editorState.read(() => $readSegments());
				const next = serializeInputSegments(segments).text;
				if (next === projectedValueRef.current) return;
				projectedValueRef.current = next;
				onValueChangeRef.current(next, segments);
			}),
		[editor],
	);

	useEffect(() => {
		const externalSegments = segments ?? parseInputSegments(value).segments;
		const externalChanged =
			value !== lastSyncedValueRef.current ||
			!inputSegmentsEqual(lastSyncedSegmentsRef.current, externalSegments);
		if (editor.isComposing() || composingRef.current) {
			if (externalChanged) pendingExternalRef.current = true;
			return;
		}
		pendingExternalRef.current = false;
		syncFromProps();
	}, [editor, segments, value, syncFromProps]);

	useEffect(() => {
		const clearCompositionTimer = (): void => {
			if (compositionTimerRef.current === null) return;
			window.clearTimeout(compositionTimerRef.current);
			compositionTimerRef.current = null;
		};
		let detachRoot: (() => void) | null = null;
		const attachRoot = (root: HTMLElement | null): void => {
			detachRoot?.();
			detachRoot = null;
			if (!root) return;
			const onCompositionStart = (): void => {
				composingRef.current = true;
				pendingExternalRef.current = false;
				clearCompositionTimer();
			};
			const onCompositionEnd = (): void => {
				clearCompositionTimer();
				// 等 Lexical 自己处理完 compositionend（更新文本节点与 isComposing 状态）后再同步；
				// 这段时间仍视为组合态，避免 Lexical 的收尾更新先把旧组合文本发回父级。
				compositionTimerRef.current = window.setTimeout(() => {
					compositionTimerRef.current = null;
					if (pendingExternalRef.current) {
						pendingExternalRef.current = false;
						syncFromPropsRef.current();
						composingRef.current = false;
						return;
					}
					composingRef.current = false;
					emitFromEditorRef.current();
				}, 0);
			};
			root.addEventListener("compositionstart", onCompositionStart, true);
			root.addEventListener("compositionend", onCompositionEnd, true);
			detachRoot = () => {
				root.removeEventListener("compositionstart", onCompositionStart, true);
				root.removeEventListener("compositionend", onCompositionEnd, true);
			};
		};
		// registerRootListener 只在根元素变化时通知，不会为已经存在的根补调一次。
		attachRoot(editor.getRootElement());
		const unregisterRoot = editor.registerRootListener(attachRoot);
		return () => {
			unregisterRoot();
			detachRoot?.();
			clearCompositionTimer();
		};
	}, [editor]);

	return null;
}
