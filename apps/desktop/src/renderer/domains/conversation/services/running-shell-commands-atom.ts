import { chatMessagesAtom } from "@shared/store/atoms";
import { selectAtom } from "jotai/utils";
import { countRunningShellCommands } from "./running-shell-commands";

/** ChatView 只订阅这个变化的数量，不再随每条流式增量拿到整份消息数组重渲染。 */
export const runningShellCommandsAtom = selectAtom(chatMessagesAtom, countRunningShellCommands);
