// 静态打包的 catalog 聚合（见相关设计记录）。供需要全量语言表的入口（如 onboarding）使用；
// 主渲染进程按需动态加载单语包（locales-zh / locales-en），避免冷启动同时解析两份翻译表。

import { enResources } from "./locales-en.js";
import { zhResources } from "./locales-zh.js";

export const resources = {
	zh: zhResources,
	en: enResources,
} as const;

export * from "./config.js";
