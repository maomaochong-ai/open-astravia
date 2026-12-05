import type { ReactNode } from "react";
import type { ActivityTabDefinition, ActivityTabId, ActivityTabMeta } from "./types";

type MetaById = ReadonlyMap<ActivityTabId, ActivityTabMeta | null>;
type MetaRender = (metaById: MetaById) => ReactNode;

/**
 * 给每个 definition **对象**一个稳定 id，用在折叠层的 React key 上。
 *
 * 不能只用标签 id：同一个位置上的 definition 对象会被换掉（插件热更新、同一 id 换了实现），
 * 而不同 definition 的 `useMeta` 内部 hook 数量不一定相同。沿用旧实例就会在同一个组件里
 * 改变 hook 顺序，React 直接报错并可能带着坏状态继续渲染。
 */
const definitionIds = new WeakMap<ActivityTabDefinition, number>();
let nextDefinitionId = 1;
function definitionKey(definition: ActivityTabDefinition): number {
	const existing = definitionIds.get(definition);
	if (existing !== undefined) return existing;
	const assigned = nextDefinitionId++;
	definitionIds.set(definition, assigned);
	return assigned;
}

/**
 * `ActivityTabMeta` 是扁平字段集合（label / icon / badge / pinned）。
 * `icon` 允许是 ReactNode：那种情况只有引用相等才算未变——插件每次渲染都新建节点时
 * 依然会重建 Map，但内置标签传字符串 class，这条路不会走到。
 */
function shallowEqualMeta(left: ActivityTabMeta, right: ActivityTabMeta): boolean {
	const leftKeys = Object.keys(left) as (keyof ActivityTabMeta)[];
	const rightKeys = Object.keys(right) as (keyof ActivityTabMeta)[];
	if (leftKeys.length !== rightKeys.length) return false;
	return leftKeys.every((key) => Object.is(left[key], right[key]));
}

interface MetaFoldProps {
	definitions: readonly ActivityTabDefinition[];
	index: number;
	/** 前面各步已经收集到的 meta；每一步产出新的 Map，而不是改写共享对象。 */
	metas: MetaById;
	render: MetaRender;
}

/**
 * 调用本步 definition 的 `useMeta`（hooks 归属本组件），并在**自己的 render 里**创建下游。
 *
 * 下游必须由本步渲染、meta 必须经 props 向下传：`useMeta` 订阅的数据变化时只有这一步会重渲，
 * 如果下游是父级传进来的现成 children，React 会因 props 引用未变而跳过它，tab 栏就停在旧状态，
 * 直到面板因为别的原因整体重渲（表现为待办 / 计划页要退出会话再进来才出现）。
 */
function MetaFoldStep({ definitions, index, metas, render }: MetaFoldProps): JSX.Element {
	const definition = definitions[index]!;
	const meta = definition.useMeta();
	// 同一份 meta 对象不重建 Map：下游把它当依赖做 useMemo，每帧换引用会让标签栏
	// 与面板模型整条链重算。只有内容真的变了才产出新 Map。
	const previous = metas.get(definition.id);
	const unchanged = previous === meta || (previous != null && meta != null && shallowEqualMeta(previous, meta));
	const next = unchanged ? metas : new Map(metas).set(definition.id, meta);
	return <MetaFold definitions={definitions} index={index + 1} metas={next} render={render} />;
}

function MetaFold(props: MetaFoldProps): JSX.Element {
	if (props.index >= props.definitions.length) return <>{props.render(props.metas)}</>;
	// 这个位置上换了 definition 就让旧实例卸载：不同 definition 的 `useMeta` 内部 hook
	// 数量不一定相同，沿用旧实例会在同一组件里改变 hook 顺序。
	return <MetaFoldStep key={definitionKey(props.definitions[props.index]!)} {...props} />;
}

interface ActivityTabMetaHostProps {
	definitions: readonly ActivityTabDefinition[];
	children: MetaRender;
}

const NO_METAS: MetaById = new Map();

/**
 * 嵌套 fold：每个 definition 一层 MetaFoldStep 调用 `useMeta`，收齐后同一 render
 * 内执行 children。避免 effect 收集的首帧空栏，且每个 step 的 hook 序列固定。
 */
export function ActivityTabMetaHost({ definitions, children }: ActivityTabMetaHostProps): JSX.Element {
	return <MetaFold definitions={definitions} index={0} metas={NO_METAS} render={children} />;
}
