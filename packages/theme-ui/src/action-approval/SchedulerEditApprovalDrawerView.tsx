import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";
import { ActionApprovalStage } from "./ActionApprovalStage";

export interface SchedulerEditApprovalDrawerViewLabels {
	readonly reject: string;
	readonly submit: string;
	readonly submitting: string;
	readonly taskId: string;
	readonly permission: string;
}

export interface SchedulerEditApprovalDrawerViewProps {
	readonly title: string;
	readonly description: string;
	readonly taskId?: string;
	readonly loadingMessage?: string;
	readonly loadError?: string | null;
	readonly error?: string | null;
	readonly responding: boolean;
	readonly countdown: string;
	readonly labels: SchedulerEditApprovalDrawerViewLabels;
	readonly onReject: () => void;
	readonly onSubmit?: () => void;
	readonly canSubmit: boolean;
	/** Host injects SchedulerApprovalFields (desktop-bound). */
	readonly fields?: ReactNode;
	readonly className?: string;
	readonly classNames?: {
		readonly content?: string;
		readonly header?: string;
		readonly body?: string;
		readonly footer?: string;
	};
}

export function SchedulerEditApprovalDrawerView({
	title,
	description,
	taskId,
	loadingMessage,
	loadError,
	error,
	responding,
	countdown,
	labels,
	onReject,
	onSubmit,
	canSubmit,
	fields,
	className,
	classNames,
}: SchedulerEditApprovalDrawerViewProps): JSX.Element {
	const showConfirm = !loadingMessage && !loadError && Boolean(onSubmit);

	return (
		<ActionApprovalStage
			title={title}
			summary={description}
			icon="icon-[solar--clock-circle-linear]"
			surfaceSlot="root.approval.schedulerEdit.panel"
			labels={{
				confirm: labels.submit,
				reject: labels.reject,
				responding: labels.submitting,
				permission: labels.permission,
			}}
			responding={responding}
			countdown={countdown}
			canConfirm={canSubmit}
			error={error}
			onReject={onReject}
			onConfirm={showConfirm ? onSubmit : undefined}
			className={cn(className, classNames?.content)}
			bodyClassName={classNames?.body}
		>
			{loadingMessage ? (
				<div className="py-10 text-center text-[12px] text-muted-foreground">{loadingMessage}</div>
			) : loadError ? (
				<div className="py-10 text-center text-[12px] text-destructive">{loadError}</div>
			) : fields ? (
				<>
					{taskId ? (
						<div className="mb-4 rounded-lg border border-border/50 bg-card/40 p-3">
							<div className="text-[11px] text-muted-foreground">{labels.taskId}</div>
							<div className="mt-1 break-all font-mono text-[11px] text-foreground">{taskId}</div>
						</div>
					) : null}
					{fields}
				</>
			) : null}
		</ActionApprovalStage>
	);
}
