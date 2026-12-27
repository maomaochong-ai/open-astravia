import { type JSX, memo, useCallback, useMemo } from "react";
import { atom, useAtomValue, useStore } from "jotai";
import { useTranslation } from "react-i18next";
import type { PluginComposerActionContext, PluginComposerActionSurface } from "@astravia-org/plugin-sdk";
import { ComposerActionRowView } from "@astravia-org/theme-ui/chat/ComposerActionRowView";
import {
	PluginActionProbeHost,
	type ProbedPluginAction,
	type PublishedPluginActions,
} from "@domains/plugins/actions/PluginActionProbes";
import { parseInputSegments } from "@shared/lib/input-tokens";
import { inputValueAtom } from "@shared/store/atoms";
import { type RegisteredComposerAction, pluginComposerActionsAtom } from "@shared/store/plugin-atoms";
import { focusInputEditor, replaceInputSegments } from "./editor/inputEditorHandle";
import { inputBlankAtom } from "./editor/tokens/projectionAtoms";

/** 交给探针的宿主上下文：草稿读写在这里统一实现，按插件权限再收窄成 SDK 的 `draft`。 */
interface ComposerHostContext {
	readonly surface: PluginComposerActionSurface;
	readonly cwd: string | null;
	readonly hasDraft: boolean;
	readonly readDraft: () => string;
	readonly replaceDraft: (text: string) => void;
}

const warned = new Set<string>();
function warnOnce(key: string, message: string): void {
	if (warned.has(key)) return;
	warned.add(key);
	console.warn(message);
}

/**
 * 把插件的 `useAction` 包一层，把宿主上下文换成 SDK 形状并按权限收窄草稿读写。
 * 包装按「原 hook + 权限」缓存：探针用 hook 的身份做 key，每次发布都新包一层会让所有探针重挂载。
 */
const wrappers = new WeakMap<object, Map<string, (context: ComposerHostContext) => unknown>>();
function wrapUseAction(action: RegisteredComposerAction): (context: ComposerHostContext) => unknown {
	const permissions = `${action.canReadDraft ? "r" : ""}${action.canWriteDraft ? "w" : ""}`;
	let byPermissions = wrappers.get(action.useAction);
	if (!byPermissions) {
		byPermissions = new Map();
		wrappers.set(action.useAction, byPermissions);
	}
	const cached = byPermissions.get(permissions);
	if (cached) return cached;
	const { pluginId, canReadDraft, canWriteDraft, useAction } = action;
	const wrapped = (host: ComposerHostContext): unknown => {
		const context: PluginComposerActionContext = {
			surface: host.surface,
			cwd: host.cwd,
			hasDraft: host.hasDraft,
			draft: {
				read: () => {
					if (canReadDraft) return host.readDraft();
					warnOnce(`${pluginId}:read`, `Plugin ${pluginId} read the draft without "conversation.draft.read"; got "".`);
					return "";
				},
				replace: (text) => {
					if (typeof text !== "string") return;
					if (canWriteDraft) {
						host.replaceDraft(text);
						return;
					}
					warnOnce(`${pluginId}:write`, `Plugin ${pluginId} tried to replace the draft without "conversation.draft.write"; ignored.`);
				},
			},
		};
		return useAction(context);
	};
	byPermissions.set(permissions, wrapped);
	return wrapped;
}

/**
 * 草稿不在 `inputValueAtom` 里的输入框（团队会话由自己的模型持有草稿）用它接管读写。
 * `replace` 要负责把焦点还给输入框。
 */
export interface ComposerDraftSource {
	readonly hasDraft: boolean;
	readonly read: () => string;
	readonly replace: (text: string) => void;
}

export interface PluginComposerActionsProps {
	readonly surface: PluginComposerActionSurface;
	readonly cwd: string | null;
	/** 缺省读写单智能体输入框的草稿。 */
	readonly draft?: ComposerDraftSource;
}

/** 输入栏模型选择器左侧的插件动作：探针收集各插件的声明，`ComposerActionRowView` 负责排布与收纳。 */
export const PluginComposerActions = memo(function PluginComposerActions({
	surface,
	cwd,
	draft,
}: PluginComposerActionsProps): JSX.Element | null {
	const registered = useAtomValue(pluginComposerActionsAtom);
	// 每次挂载一份：页面卸载后插件探针的发布不会残留到下一次。
	const itemsAtom = useMemo(() => atom<PublishedPluginActions>({}), []);
	const probed = useMemo<ProbedPluginAction<ComposerHostContext>[]>(
		() =>
			registered
				.filter((action) => !action.surfaces || action.surfaces.includes(surface))
				.map((action) => ({ pluginId: action.pluginId, actionId: action.actionId, useAction: wrapUseAction(action) })),
		[registered, surface],
	);
	// 只在空与非空之间切换时变化：插件的 hook 不会每敲一个字重跑一次。
	const inputBlank = useAtomValue(inputBlankAtom);
	const store = useStore();
	const readInput = useCallback(() => store.get(inputValueAtom), [store]);
	const replaceInput = useCallback((text: string) => {
		replaceInputSegments(parseInputSegments(text).segments);
		focusInputEditor();
	}, []);
	const hasDraft = draft ? draft.hasDraft : !inputBlank;
	const readDraft = draft?.read ?? readInput;
	const replaceDraft = draft?.replace ?? replaceInput;
	const context = useMemo<ComposerHostContext>(
		() => ({ surface, cwd, hasDraft, readDraft, replaceDraft }),
		[surface, cwd, hasDraft, readDraft, replaceDraft],
	);
	if (probed.length === 0) return null;
	return (
		<>
			<PluginActionProbeHost registered={probed} context={context} itemsAtom={itemsAtom} />
			<ComposerActionRow probed={probed} itemsAtom={itemsAtom} />
		</>
	);
});

function ComposerActionRow({
	probed,
	itemsAtom,
}: {
	readonly probed: readonly ProbedPluginAction<ComposerHostContext>[];
	readonly itemsAtom: ReturnType<typeof atom<PublishedPluginActions>>;
}): JSX.Element | null {
	const { t } = useTranslation("chat");
	const published = useAtomValue(itemsAtom);
	// 显示顺序就是注册表的顺序；声明了 `null`（此刻不适用）的不占位。
	const items = useMemo(
		() => probed.flatMap((action) => (published[action.actionId] ? [published[action.actionId]] : [])),
		[probed, published],
	);
	return <ComposerActionRowView items={items} labels={{ more: t("inputBar.toolbar.moreActions") }} />;
}
