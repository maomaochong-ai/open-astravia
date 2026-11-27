import { atom } from "jotai";

/**
 * 「导出诊断包」引导弹窗是否打开。
 *
 * 打开这个状态而不是直接开始导出：诊断包里有什么、会不会上传、导出之后怎么反馈，这三件事
 * 都要在用户按下导出之前说清楚（见 ADR-0087 的诊断包约定）。
 */
export const diagnosticsExportDialogOpenAtom = atom(false);
