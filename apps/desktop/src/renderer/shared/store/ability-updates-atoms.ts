import { atom } from "jotai";

/** 可更新的扩展数量，侧边栏「能力」入口的角标用。由 AbilityUpdateWatcher 与能力页写入。 */
export const abilityUpdateCountAtom = atom(0);
