import type { PluginConversationTurn } from "@astravia-org/plugin-sdk";
import {
	asPluginConversationTurn,
	PLUGIN_TURN_CUSTOM_TYPE,
	pluginTurnFeedItemId,
} from "@shared/conversation/plugin-turn";
import { createConversationFeedState } from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { fullHistoryToChat } from "./chat-service";
import { reduceConversationFeed } from "./conversation-feed";

function turn(overrides: Partial<PluginConversationTurn> = {}): PluginConversationTurn {
	return {
		id: "turn-1",
		pluginId: "farsight",
		source: "suggestion",
		goal: "打开应用查看内容并总结",
		phase: "summarizing",
		actions: [{ id: "a1", text: "打开应用", status: "done" }],
		reply: "",
		status: "running",
		startedAt: 1000,
		...overrides,
	};
}

describe("plugin conversation turn channel", () => {
	it("validates untrusted persisted turns and drops malformed payloads", () => {
		expect(asPluginConversationTurn(turn())?.id).toBe("turn-1");
		expect(asPluginConversationTurn({ ...turn(), actions: [{ text: "", status: "done" }] })).toBeNull();
		expect(asPluginConversationTurn({ ...turn(), source: "unknown" })).toBeNull();
		expect(asPluginConversationTurn(null)).toBeNull();
		expect(
			asPluginConversationTurn({
				...turn(),
				recordRef: { recordType: "execution", recordId: "exec-1", title: "任务" },
			})?.recordRef,
		).toEqual({ recordType: "execution", recordId: "exec-1", title: "任务" });
		expect(
			asPluginConversationTurn({ ...turn(), recordRef: { recordType: "", recordId: "x" } })?.recordRef,
		).toBeUndefined();
	});

	it("upserts the same feed item for streaming updates and ignores other runtimes", () => {
		let state = createConversationFeedState("runtime-1");
		state = reduceConversationFeed(state, {
			type: "pluginTurn.upsert",
			runtimeId: "runtime-1",
			turn: turn(),
		});
		expect(state.items).toHaveLength(1);
		const first = state.items[0];
		expect(first?.kind).toBe("event");
		if (first?.kind === "event") {
			expect(first.id).toBe(pluginTurnFeedItemId(turn()));
			expect(first.event).toMatchObject({ kind: "plugin-turn", turn: { reply: "" } });
		}

		state = reduceConversationFeed(state, {
			type: "pluginTurn.upsert",
			runtimeId: "runtime-1",
			turn: turn({ reply: "流式第一段" }),
		});
		state = reduceConversationFeed(state, {
			type: "pluginTurn.upsert",
			runtimeId: "runtime-1",
			turn: turn({ reply: "流式第一段\n第二段", status: "done" }),
		});
		expect(state.items).toHaveLength(1);
		const updated = state.items[0];
		if (updated?.kind === "event" && updated.event.kind === "plugin-turn") {
			expect(updated.event.turn.reply).toBe("流式第一段\n第二段");
			expect(updated.event.turn.status).toBe("done");
		}

		state = reduceConversationFeed(state, {
			type: "pluginTurn.upsert",
			runtimeId: "runtime-2",
			turn: turn({ id: "turn-2", goal: "另一个会话" }),
		});
		expect(state.items).toHaveLength(1);
	});

	it("replays persisted plugin turns from session history with the same id", () => {
		const persisted = turn({ reply: "# 标题", status: "done", endedAt: 2000 });
		const items = fullHistoryToChat([
			{
				type: "custom_marker",
				customType: PLUGIN_TURN_CUSTOM_TYPE,
				details: persisted,
				timestamp: "1970-01-01T00:00:01.000Z",
			},
		]);
		expect(items).toHaveLength(1);
		const item = items[0];
		expect(item?.kind).toBe("event");
		if (item?.kind === "event" && item.event.kind === "plugin-turn") {
			expect(item.id).toBe(pluginTurnFeedItemId(persisted));
			expect(item.event.turn.reply).toBe("# 标题");
		}
	});
});
