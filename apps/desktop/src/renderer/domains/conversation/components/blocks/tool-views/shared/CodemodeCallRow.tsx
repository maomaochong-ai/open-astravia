import { compactCallArgument, formatCallArguments, legacyCallCuts } from "@shared/conversation/codemode-runs";
import type { CodemodeCallRecord } from "@astravia/coding-agent/codemode";
import { ScrollFade } from "@astravia-org/theme-ui/shared";
import { useTranslation } from "react-i18next";
import { formatDurationCompact } from "./format";
import { parseMcpTool, toolIcon, toolLabel } from "./parse-tool";

function callName(toolName: string): string {
	return toolLabel({ type: "tool_call", toolCallId: "", toolName, args: {}, status: "success" }).name;
}

/** One text of a call in its own scrolling box, with a note when the stored text was cut. */
function CallText({
	label,
	text,
	omittedChars,
	legacyCut,
	failed = false,
}: {
	label: string;
	text: string;
	omittedChars: number | undefined;
	legacyCut: boolean;
	failed?: boolean;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const note = omittedChars
		? t("codemodeView.omittedChars", { count: omittedChars, formatted: omittedChars.toLocaleString("en-US") })
		: legacyCut
			? t("codemodeView.legacyCut")
			: null;
	return (
		<div className="grid min-w-0 gap-1">
			<div className="text-[10px] text-muted-foreground/50">{label}</div>
			<div className="min-w-0 rounded-md bg-muted/40">
				<ScrollFade
					edges="both"
					fadeSize={20}
					tabIndex={0}
					role="region"
					aria-label={label}
					className="max-h-[200px] overflow-auto px-3 py-2"
				>
					<pre
						className={`whitespace-pre-wrap break-words text-[11px] leading-[1.5] ${failed ? "text-destructive/70" : "text-muted-foreground/80"}`}
					>
						{text}
					</pre>
				</ScrollFade>
			</div>
			{note ? <div className="text-[10px] text-muted-foreground/70">{note}</div> : null}
		</div>
	);
}

/**
 * One nested call: tool, its main argument on a single line, then status and duration pinned to the right.
 * Its arguments and result open on expand and are always open for a failure.
 */
export function CodemodeCallRow({ call }: { call: CodemodeCallRecord }): JSX.Element {
	const { t } = useTranslation("chat");
	const failed = call.status === "error";
	const server = parseMcpTool(call.toolName)?.server;
	const argument = compactCallArgument(call.inputPreview);
	const legacyCuts = legacyCallCuts(call);
	const callArguments = formatCallArguments(call.inputPreview);
	return (
		<details className="min-w-0 text-[11px]" open={failed || undefined} data-status={call.status}>
			<summary className="flex min-w-0 cursor-pointer list-none items-baseline gap-2 py-0.5 [&::-webkit-details-marker]:hidden">
				<span
					className={`${toolIcon(call.toolName)} size-3 shrink-0 translate-y-[2px] ${failed ? "text-destructive/70" : "text-emerald-400"}`}
					role="img"
					aria-label={failed ? t("codemodeView.statusError") : t("codemodeView.statusOk")}
				/>
				{server ? <span className="shrink-0 text-muted-foreground/50">{server}</span> : null}
				<span className="shrink-0 font-medium text-foreground/70">{callName(call.toolName)}</span>
				<span className="min-w-0 flex-1 truncate font-mono text-muted-foreground/50" title={argument}>
					{argument}
				</span>
				<span className="shrink-0 tabular-nums text-muted-foreground/40">{formatDurationCompact(call.durationMs)}</span>
			</summary>
			{callArguments || call.summary ? (
				<div className="ml-5 grid min-w-0 gap-2 pb-2 pt-1">
					{callArguments ? (
						<CallText
							label={t("codemodeView.callArguments")}
							text={callArguments}
							omittedChars={call.inputOmittedChars}
							legacyCut={legacyCuts.input}
						/>
					) : null}
					{call.summary ? (
						<CallText
							label={t("codemodeView.callResult")}
							text={call.summary}
							omittedChars={call.summaryOmittedChars}
							legacyCut={legacyCuts.result}
							failed={failed}
						/>
					) : null}
				</div>
			) : null}
		</details>
	);
}
