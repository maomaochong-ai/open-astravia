import type { JSX, ReactNode } from "react";
import { ActionApprovalStage, type ActionApprovalStageLabels } from "./ActionApprovalStage";

export interface ThemeChangeApprovalViewProps {
	readonly title: string;
	readonly summary: string;
	readonly labels: ActionApprovalStageLabels;
	readonly responding: boolean;
	readonly countdown: string;
	readonly canConfirm: boolean;
	readonly error: string | null;
	readonly onConfirm: () => void;
	readonly onReject: () => void;
	readonly hasInput: boolean;
	readonly picker: ReactNode;
	readonly rawInput: unknown;
}

export function ThemeChangeApprovalView({
	title,
	summary,
	labels,
	responding,
	countdown,
	canConfirm,
	error,
	onConfirm,
	onReject,
	hasInput,
	picker,
	rawInput,
}: ThemeChangeApprovalViewProps): JSX.Element {
	return (
		<ActionApprovalStage
			title={title}
			summary={summary}
			icon="icon-[solar--palette-linear]"
			surfaceSlot="root.approval.appearance.panel"
			labels={labels}
			responding={responding}
			countdown={countdown}
			canConfirm={canConfirm}
			error={error}
			onConfirm={onConfirm}
			onReject={onReject}
		>
			{hasInput ? (
				picker
			) : (
				<pre className="max-h-[200px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/50 bg-background/50 p-3 font-mono text-[11px] leading-5 text-foreground">
					{JSON.stringify(rawInput, null, 2)}
				</pre>
			)}
		</ActionApprovalStage>
	);
}
