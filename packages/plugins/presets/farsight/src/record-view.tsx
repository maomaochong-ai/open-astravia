import type { PluginRecordMessage, PluginRecordViewProps } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useState } from "react";
import type { JSX } from "react";
import { useFarsightTranslation } from "./i18n";
import type { FarsightExecutionRecord, OperationStep } from "./model";
import { getFarsightRepository } from "./repository";

function displayStepTarget(
	t: (key: string, params?: Record<string, string | number>) => string,
	target: string | undefined,
	stepText?: string,
): string {
	if (!target || target === "-" || target === stepText) return "";
	if (target === "own-window") return t("capsule.targetOwn");
	if (target === "frontmost") return t("capsule.targetFrontmost");
	return target;
}

function recordMessages(
	record: FarsightExecutionRecord,
	t: (key: string, params?: Record<string, string | number>) => string,
): PluginRecordMessage[] {
	const messages: PluginRecordMessage[] = [{ id: `${record.id}-user`, role: "user", text: record.goal }];
	const fallbackReply =
		record.steps.length > 0
			? [
					t("companion.reply.completedSummary", { count: record.steps.length }),
					...record.steps.map((step: OperationStep, index: number) => {
						const target = displayStepTarget(t, step.target, step.text);
						return `${index + 1}. ${step.text}${target ? ` → ${target}` : ""}${step.note ? ` (${step.note})` : ""}`;
					}),
				].join("\n")
			: undefined;
	for (const [index, entry] of (record.trace ?? []).entries()) {
		if (entry.kind !== "model" || !entry.text.trim()) continue;
		messages.push({ id: `${record.id}-trace-${index}`, role: "assistant", text: entry.text });
	}
	const reply = (record.agentReply ?? fallbackReply ?? "").trim();
	if (reply) {
		const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
		if (!lastAssistant || lastAssistant.text.trim() !== reply) {
			messages.push({
				id: `${record.id}-reply`,
				role: "assistant",
				text: reply,
				streaming: record.status === "partial",
			});
		}
	}
	return messages;
}

function FallbackMessages({ messages }: { messages: readonly PluginRecordMessage[] }): JSX.Element {
	return (
		<div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-6 py-8">
			{messages.map((message) => (
				<p
					key={message.id}
					className={
						message.role === "user"
							? "self-end whitespace-pre-wrap rounded-2xl bg-foreground/[0.06] px-4 py-2 text-[14px]"
							: "whitespace-pre-wrap text-[14px] leading-relaxed"
					}
				>
					{message.text}
				</p>
			))}
		</div>
	);
}

function RecordContent({
	record,
	renderMessageList,
}: {
	record: FarsightExecutionRecord;
	renderMessageList?: PluginRecordViewProps["renderMessageList"];
}): JSX.Element {
	const { t } = useFarsightTranslation();
	const messages = useMemo(() => recordMessages(record, t), [record, t]);
	if (renderMessageList) return <>{renderMessageList(messages)}</>;
	return <FallbackMessages messages={messages} />;
}

/** 宿主对话区记录页里挂载的千里眼记录组件，按 recordId 读取已落盘记录。 */
export function FarsightRecordView({ recordId, renderMessageList }: PluginRecordViewProps): JSX.Element {
	const { t } = useFarsightTranslation();
	const [record, setRecord] = useState<FarsightExecutionRecord | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		const repository = getFarsightRepository();
		if (!repository) {
			setRecord(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		const load = (): void => {
			void repository
				.read(recordId)
				.then((next) => {
					if (cancelled) return;
					setRecord(next);
					setLoading(false);
				})
				.catch(() => {
					if (cancelled) return;
					setRecord(null);
					setLoading(false);
				});
		};
		load();
		const unsubscribeRepository = repository.subscribe?.(load);
		return () => {
			cancelled = true;
			unsubscribeRepository?.();
		};
	}, [recordId]);

	if (loading) {
		return (
			<div className="flex h-full min-h-0 flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground">
				…
			</div>
		);
	}
	if (!record) {
		return (
			<div
				data-farsight-record-missing
				className="flex h-full min-h-0 flex-1 items-center justify-center p-8 text-[13px] text-muted-foreground"
			>
				{t("history.empty")}
			</div>
		);
	}
	return (
		<div className="flex h-full min-h-0 flex-1 flex-col" data-farsight-record-view={record.id}>
			<RecordContent record={record} renderMessageList={renderMessageList} />
		</div>
	);
}
