import { Button } from "@astravia-org/ui";
import type { JSX } from "react";

export interface SandboxPermissionCardLabels {
	deny: string;
	allow: string;
	allowSession: string;
}

export interface SandboxPermissionRequestModel {
	title: string;
	message: string;
	sensitive?: boolean;
	onConfirm: () => void;
	onCancel: () => void;
	onAllowSession?: () => void;
}

export interface SandboxPermissionCardProps {
	labels: SandboxPermissionCardLabels;
	request: SandboxPermissionRequestModel;
}

export function SandboxPermissionCard({ labels, request }: SandboxPermissionCardProps): JSX.Element {
	return (
		<div className="flex flex-col gap-2.5 p-1">
			<div className="flex items-start gap-2.5">
				<span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-500">
					<span className="icon-[solar--shield-keyhole-minimalistic-linear] h-4 w-4" />
				</span>
				<div className="min-w-0 flex-1 pt-1 text-[13px] leading-5 font-medium text-foreground">
					{request.title}
				</div>
			</div>
			<div className="max-h-44 overflow-auto rounded-xl border border-border/60 bg-muted/35 px-3 py-2.5 font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-foreground/85 select-text">
				{request.message}
			</div>
			<div className="flex items-center justify-end gap-1.5 pt-0.5">
				<Button type="button" variant="ghost" size="sm" onClick={request.onCancel} className="text-muted-foreground">
					{labels.deny}
				</Button>
				{!request.sensitive && request.onAllowSession ? (
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={request.onAllowSession}
						className="border-amber-500/35 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
					>
						{labels.allowSession}
					</Button>
				) : null}
				<Button
					type="button"
					size="sm"
					onClick={request.onConfirm}
					className="bg-amber-500 text-white hover:bg-amber-600"
				>
					{labels.allow}
				</Button>
			</div>
		</div>
	);
}
