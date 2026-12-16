import type { JSX, ReactNode } from "react";
import { Button } from "@astravia-org/ui/button";
import { Dialog, DialogContent } from "@astravia-org/ui/dialog";
import { cn } from "@astravia-org/ui/utils";
import { ThemeSurface } from "../appearance/ThemeSurface";
import { ActionApprovalStage } from "./ActionApprovalStage";

/**
 * 领域 manage 审批外壳，视觉与交互对齐 BatchTasksApprovalFrameView：
 * - 图标 + 标题 + badge 头
 * - 自定义 children 主体
 * - 不可点遮罩关闭；Dialog / 全屏舞台（drawer/stage）
 */
export interface ManageActionApprovalFrameViewLabels {
	readonly reject: string;
	readonly confirm: string;
	readonly responding: string;
	readonly permission: string;
}

export interface ManageActionApprovalFrameViewProps {
	readonly presentation: "dialog" | "drawer" | "stage";
	readonly title: string;
	readonly summary: string;
	readonly icon: string;
	readonly badge?: string;
	readonly destructive?: boolean;
	readonly labels: ManageActionApprovalFrameViewLabels;
	readonly responding: boolean;
	readonly countdown: string;
	readonly canApprove?: boolean;
	readonly error?: string | null;
	readonly onReject: () => void;
	readonly onApprove: () => void;
	readonly children: ReactNode;
	readonly className?: string;
}

export function ManageActionApprovalFrameView({
	presentation,
	title,
	summary,
	icon,
	badge,
	destructive,
	labels,
	responding,
	countdown,
	canApprove = true,
	error,
	onReject,
	onApprove,
	children,
	className,
}: ManageActionApprovalFrameViewProps): JSX.Element {
	const content = (
		<>
			<div className="border-b border-border/60 p-5">
				<div className="flex items-start gap-3">
					<div
						className={cn(
							"flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
							destructive ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
						)}
					>
						<span className={`${icon} h-5 w-5`} />
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
							{badge && (
								<span
									className={cn(
										"rounded-full px-2 py-0.5 text-[10px] font-semibold",
										destructive
											? "bg-destructive/10 text-destructive"
											: "bg-primary/10 text-primary",
									)}
								>
									{badge}
								</span>
							)}
						</div>
						<p className="mt-1 text-[12px] leading-5 text-muted-foreground">{summary}</p>
					</div>
				</div>
			</div>

			<div className="space-y-3 p-5">{children}</div>

			<div className="border-t border-border/60 px-5 py-4">
				<div className="mb-3 text-[10px] text-muted-foreground">{labels.permission}</div>
				{error && <div className="mb-3 text-[11px] text-destructive">{error}</div>}
				<div className="flex justify-end gap-2">
					<Button variant="outline" size="sm" disabled={responding} onClick={onReject}>
						{labels.reject}（{countdown}）
					</Button>
					<Button
						size="sm"
						variant={destructive ? "destructive" : "default"}
						disabled={responding || !canApprove}
						onClick={onApprove}
					>
						{responding ? labels.responding : labels.confirm}
					</Button>
				</div>
			</div>
		</>
	);

	if (presentation !== "dialog") {
		return (
			<ActionApprovalStage
				title={title}
				summary={summary}
				icon={icon}
				badge={badge}
				destructive={destructive}
				surfaceSlot="root.approval.manage.panel"
				labels={labels}
				responding={responding}
				countdown={countdown}
				canConfirm={canApprove}
				error={error}
				onReject={onReject}
				onConfirm={onApprove}
				className={className}
				bodyClassName="space-y-3"
			>
				{children}
			</ActionApprovalStage>
		);
	}

	return (
		<Dialog open>
			<DialogContent
				className={cn("overflow-visible p-0 sm:max-w-[560px]", className)}
				showCloseButton={false}
				onInteractOutside={(event) => event.preventDefault()}
			>
				<ThemeSurface slot="root.approval.manage.panel" />
				<div className="relative z-10 max-h-[90vh] overflow-y-auto rounded-[inherit]">{content}</div>
			</DialogContent>
		</Dialog>
	);
}
