import { pageHeaderInfoAtom, pageHeaderRightSlotAtom, pageHeaderTitleAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { type ReactNode, useEffect } from "react";

export interface SettingsPageHeader {
	readonly title: string;
	/** 页面描述；不再占内容区，收进标题右侧的 info 图标。 */
	readonly description?: ReactNode;
	/** 原先跟标题同行的右侧动作，移到页头最右。 */
	readonly action?: ReactNode;
}

/**
 * 把设置子页的标题交给全局页头：标题落在返回与搜索按钮右侧，描述挂成标题后的
 * info 图标，操作贴页头最右。子页因此不再自己渲染标题行，内容区顶端直接进内容。
 *
 * 这里只负责写入，卸载时不清空：切标签是「旧页卸载 → 新页挂载」，清空会露出路由
 * 兜底标题闪一帧。离开整个设置页时由设置页模型统一复位。
 */
export function useSettingsPageHeader({ title, description, action }: SettingsPageHeader): void {
	const setTitle = useSetAtom(pageHeaderTitleAtom);
	const setInfo = useSetAtom(pageHeaderInfoAtom);
	const setAction = useSetAtom(pageHeaderRightSlotAtom);

	useEffect(() => {
		setTitle(title);
	}, [setTitle, title]);

	useEffect(() => {
		setInfo(description ?? null);
	}, [description, setInfo]);

	useEffect(() => {
		setAction(action ?? null);
	}, [action, setAction]);

	// 离开设置页（如从「蜂巢模式」跳到能力页）时右侧动作必须清掉，否则会留在其他页面的页头。
	useEffect(() => {
		return () => {
			setAction(null);
		};
	}, [setAction]);
}
