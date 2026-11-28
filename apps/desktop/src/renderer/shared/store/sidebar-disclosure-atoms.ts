import { atom } from "jotai";

/**
 * 「项目」区的折叠状态。
 *
 * 放全局 atom 而不是组件内 useState：切会话、切工作空间、面板重挂载都会重建组件树，
 * 局部状态会悄悄回到展开，用户刚收起来的那一片又弹回来。
 *
 * 不持久化到存储：这是一次会话里的阅读姿态，重开应用回到展开更符合预期。
 */
export const sidebarProjectsOpenAtom = atom(true);
