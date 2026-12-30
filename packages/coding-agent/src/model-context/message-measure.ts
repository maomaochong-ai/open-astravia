import type { AgentMessage } from "@astravia/agent-core";
import { type Message, memoizeByMessage } from "@astravia/ai";

/** 按消息对象记住测量结果（token 数、字节数）；产品自有的消息种类内容结构各异，不缓存。 */
export function memoizeMessageMeasure(measure: (message: AgentMessage) => number): (message: AgentMessage) => number {
	const memoized = memoizeByMessage<Message, number>(measure);
	return (message) =>
		message.role === "user" || message.role === "assistant" || message.role === "toolResult"
			? memoized(message)
			: measure(message);
}
