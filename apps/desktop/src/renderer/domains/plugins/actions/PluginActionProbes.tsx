import { type JSX, type ReactNode, createElement, memo, useCallback, useLayoutEffect, useRef } from "react";
import { type PrimitiveAtom, useSetAtom } from "jotai";
import type { HeaderActionBarItem } from "@astravia-org/theme-ui/chat";
import { HeaderSlot } from "../components/WorkspaceViewHeaderSlot";
import { type NormalizedPluginAction, normalizePluginAction, pluginActionSignature } from "./normalize";

/** 一个用 React hook 声明自己此刻状态的插件动作（顶栏动作等）。 */
export interface ProbedPluginAction<Context> {
	readonly pluginId: string;
	/** Namespaced id (`${pluginId}:${contributionId}`)，同时是发布出去的那一项的 key。 */
	readonly actionId: string;
	readonly useAction: (context: Context) => unknown;
}

/** 发布出去的一项：顶栏按钮组直接用；输入栏还会读 `busy`、`tooltipLinks` 与 `tooltipDescription`。 */
export type PluginActionItem = HeaderActionBarItem & {
	readonly busy?: boolean;
	readonly tooltipDescription?: string;
	readonly tooltipLinks?: readonly { id: string; label: string; icon?: ReactNode; onSelect: () => void }[];
};

export type PublishedPluginActions = Readonly<Record<string, PluginActionItem>>;

/** 插件回调抛错（含异步）只记日志，不能冒到宿主的事件处理里去。 */
function guarded(pluginId: string, fn: () => unknown): () => void {
	return () => {
		try {
			const result = fn();
			if (result instanceof Promise) result.catch((error) => console.error(`Plugin action failed: ${pluginId}`, error));
		} catch (error) {
			console.error(`Plugin action failed: ${pluginId}`, error);
		}
	};
}

/**
 * 把规范化后的声明变成按钮组的一项。回调不直接捕获某一次渲染的函数，而是通过 `latest` 读最新一次声明：
 * 声明内容没变时探针不会重新发布（见 `pluginActionSignature`），已经发布出去的项点击时仍要调到最新的回调。
 */
function toBarItem(
	action: ProbedPluginAction<never>,
	value: NormalizedPluginAction,
	latest: { current: NormalizedPluginAction },
): PluginActionItem {
	const { behavior } = value;
	const common = {
		key: action.actionId,
		title: value.title,
		icon: value.icon,
		...(value.label ? { label: value.label } : {}),
		...(value.labelRole ? { labelRole: value.labelRole } : {}),
		badge: value.badge,
		...(value.tone ? { tone: value.tone } : {}),
		active: value.active,
		disabled: value.disabled,
		...(value.disabledReason ? { disabledReason: value.disabledReason } : {}),
		...(value.promoteWhenActive ? { promoteWhenActive: true } : {}),
		...(value.busy ? { busy: true } : {}),
		...(value.tooltipDescription ? { tooltipDescription: value.tooltipDescription } : {}),
		...(value.tooltipLinks.length > 0
			? {
					tooltipLinks: value.tooltipLinks.map((link) => ({
						id: link.id,
						label: link.label,
						...(link.icon !== undefined ? { icon: link.icon } : {}),
						onSelect: guarded(action.pluginId, () =>
							latest.current.tooltipLinks.find((entry) => entry.id === link.id)?.onSelect(),
						),
					})),
				}
			: {}),
	};
	if (behavior.type === "menu") {
		return {
			...common,
			behavior: {
				type: "menu",
				items: behavior.items.map((item) => ({
					...item,
					onSelect: guarded(action.pluginId, () => {
						const current = latest.current.behavior;
						if (current.type === "menu") current.items.find((entry) => entry.id === item.id)?.onSelect?.();
					}),
				})),
			},
		};
	}
	if (behavior.type === "popover") {
		const popover = behavior.popover;
		return {
			...common,
			behavior: {
				type: "popover",
				size: popover.size,
				host: popover.host,
				...(popover.dialogTitle ? { dialogTitle: popover.dialogTitle } : {}),
				// 气泡内容在宿主浮层里渲染，要放回插件自己的 i18n 目录与 CSS 作用域，并隔离它的错误。
				render: (api) => {
					const current = latest.current.behavior;
					if (current.type !== "popover") return null;
					return (
						<HeaderSlot pluginId={action.pluginId} slotKey={`${action.actionId}:popover`}>
							{createElement(current.popover.component, { close: api.close })}
						</HeaderSlot>
					);
				},
			},
		};
	}
	return {
		...common,
		behavior: {
			type: "click",
			onClick: guarded(action.pluginId, () => {
				const current = latest.current.behavior;
				if (current.type === "click") current.onClick();
			}),
		},
	};
}

// 同一个贡献被重新注册（插件热重载）时 hook 函数会变：用它换 key，让 React 重建探针，
// 否则同一个组件实例前后调用了不同的 hook 序列会直接报错。
const hookIds = new WeakMap<object, number>();
let nextHookId = 0;
function hookId(fn: object): number {
	let id = hookIds.get(fn);
	if (id === undefined) {
		id = nextHookId++;
		hookIds.set(fn, id);
	}
	return id;
}

/**
 * 一个插件动作的「探针」：在宿主里调用插件的 `useAction()` hook，把声明校验后发布给按钮组。
 * 不渲染任何内容。发布走独立的 atom，探针所在的父级不订阅它——否则「发布 → 父级更新 →
 * i18n 作用域换了 context 值 → 探针重渲染 → 再发布」会死循环（Maximum update depth exceeded）。
 */
const ActionProbe = memo(function ActionProbe<Context>({
	action,
	context,
	onItem,
}: {
	readonly action: ProbedPluginAction<Context>;
	readonly context: Context;
	readonly onItem: (key: string, item: PluginActionItem | null) => void;
}): null {
	const raw = action.useAction(context);
	const { value, problem } = normalizePluginAction(raw);
	const warned = useRef<string | null>(null);
	if (problem && warned.current !== problem) {
		warned.current = problem;
		console.warn(`Plugin action ignored: ${action.actionId} — ${problem}`);
	}
	const latest = useRef(value);
	if (value) latest.current = value;
	const signature = value ? pluginActionSignature(value, hookId) : null;
	const published = useRef<string | null | undefined>(undefined);
	useLayoutEffect(() => {
		// 声明没变就不通知按钮组：插件每次重渲染（比如流式期间）都会走到这里，不去重的话每次都会让整排按钮重渲。
		if (published.current === signature) return;
		published.current = signature;
		onItem(
			action.actionId,
			value ? toBarItem(action as ProbedPluginAction<never>, value, latest as { current: NormalizedPluginAction }) : null,
		);
	});
	useLayoutEffect(
		() => () => {
			onItem(action.actionId, null);
			// 卸载后（含 StrictMode 的卸载再挂载）要能重新发布。
			published.current = undefined;
		},
		[action.actionId, onItem],
	);
	return null;
}) as <Context>(props: {
	readonly action: ProbedPluginAction<Context>;
	readonly context: Context;
	readonly onItem: (key: string, item: PluginActionItem | null) => void;
}) => null;

/**
 * 所有探针放在这里，只依赖已注册的动作列表与上下文；外面的 props 变化（内置按钮重算）不会波及它们。
 * 发布结果写进 `itemsAtom`，由按钮组自己订阅。
 */
export const PluginActionProbeHost = memo(function PluginActionProbeHost<Context>({
	registered,
	context,
	itemsAtom,
}: {
	readonly registered: readonly ProbedPluginAction<Context>[];
	readonly context: Context;
	readonly itemsAtom: PrimitiveAtom<PublishedPluginActions>;
}): JSX.Element {
	const setItems = useSetAtom(itemsAtom);
	const onItem = useCallback(
		(key: string, item: PluginActionItem | null) => {
			setItems((previous) => {
				if (item === null) {
					if (!(key in previous)) return previous;
					const { [key]: _removed, ...rest } = previous;
					return rest;
				}
				return { ...previous, [key]: item };
			});
		},
		[setItems],
	);
	return (
		<div hidden aria-hidden="true" data-plugin-action-probes="true">
			{registered.map((action) => (
				<HeaderSlot key={`${action.actionId}#${hookId(action.useAction)}`} pluginId={action.pluginId} slotKey={action.actionId}>
					<ActionProbe action={action} context={context} onItem={onItem} />
				</HeaderSlot>
			))}
		</div>
	);
}) as <Context>(props: {
	readonly registered: readonly ProbedPluginAction<Context>[];
	readonly context: Context;
	readonly itemsAtom: PrimitiveAtom<PublishedPluginActions>;
}) => JSX.Element;
