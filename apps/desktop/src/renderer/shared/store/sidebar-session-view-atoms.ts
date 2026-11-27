import { atomWithStorage } from "jotai/utils";

/**
 * 侧栏会话的排序方式。
 *
 * - `updated`：按最后一条消息的时间倒序，运行中 / 等用户处理的会话排在未置顶会话之前；
 * - `created`：按会话创建时间倒序，活跃状态不参与——否则每次开始或结束运行，整列都会跳。
 *
 * 只存一个短字符串，坏值一律回落 `updated`：侧栏是打开应用第一眼看到的东西，
 * 不能因为一条设置读不出来就整个列表错序。
 */
export type SidebarSessionSort = "updated" | "created";

export const SIDEBAR_SESSION_SORT_STORAGE_KEY = "astravia-sidebar-session-sort";

export const DEFAULT_SIDEBAR_SESSION_SORT: SidebarSessionSort = "updated";

function normalize(value: unknown): SidebarSessionSort {
	return value === "created" ? "created" : DEFAULT_SIDEBAR_SESSION_SORT;
}

export const sidebarSessionSortAtom = atomWithStorage<SidebarSessionSort>(
	SIDEBAR_SESSION_SORT_STORAGE_KEY,
	DEFAULT_SIDEBAR_SESSION_SORT,
	{
		getItem: (key, initialValue) => {
			try {
				const raw = globalThis.localStorage?.getItem(key);
				return raw === null || raw === undefined ? initialValue : normalize(raw);
			} catch {
				return initialValue;
			}
		},
		setItem: (key, value) => {
			try {
				globalThis.localStorage?.setItem(key, value);
			} catch {
				// 存储不可用时当前窗口仍按新选择排序。
			}
		},
		removeItem: (key) => {
			try {
				globalThis.localStorage?.removeItem(key);
			} catch {
				// 同上。
			}
		},
	},
);

/**
 * 侧栏会话的分组方式。
 *
 * - `project`：按项目分组，默认「对话」区在最上；
 * - `flat`：把各项目会话并进一个列表，跨项目一起按时间排。
 */
export type SidebarSessionGrouping = "project" | "flat";

export const SIDEBAR_SESSION_GROUPING_STORAGE_KEY = "astravia-sidebar-session-grouping";

export const DEFAULT_SIDEBAR_SESSION_GROUPING: SidebarSessionGrouping = "project";

function normalizeGrouping(value: unknown): SidebarSessionGrouping {
	return value === "flat" ? "flat" : DEFAULT_SIDEBAR_SESSION_GROUPING;
}

export const sidebarSessionGroupingAtom = atomWithStorage<SidebarSessionGrouping>(
	SIDEBAR_SESSION_GROUPING_STORAGE_KEY,
	DEFAULT_SIDEBAR_SESSION_GROUPING,
	{
		getItem: (key, initialValue) => {
			try {
				const raw = globalThis.localStorage?.getItem(key);
				return raw === null || raw === undefined ? initialValue : normalizeGrouping(raw);
			} catch {
				return initialValue;
			}
		},
		setItem: (key, value) => {
			try {
				globalThis.localStorage?.setItem(key, value);
			} catch {
				// 存储不可用时当前窗口仍按新选择分组。
			}
		},
		removeItem: (key) => {
			try {
				globalThis.localStorage?.removeItem(key);
			} catch {
				// 同上。
			}
		},
	},
);
