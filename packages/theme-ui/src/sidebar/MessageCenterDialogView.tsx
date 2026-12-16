import type { JSX, ReactNode } from "react";
import { motion } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Button } from "@astravia-org/ui/button";
import { StageDialog } from "../shared/StageDialogContent";

export const MESSAGE_CENTER_DIALOG_SPRING = {
	type: "spring" as const,
	stiffness: 420,
	damping: 32,
};

export interface MessageCenterDialogViewProps {
	readonly open: boolean;
	readonly title: string;
	readonly onClose: () => void;
	readonly onOpenChange: (open: boolean) => void;
	readonly tabs: ReactNode;
	readonly content: ReactNode;
}

export function MessageCenterDialogView({
	open,
	title,
	onClose,
	onOpenChange,
	tabs,
	content,
}: MessageCenterDialogViewProps): JSX.Element {
	return (
		<StageDialog
			open={open}
			onOpenChange={onOpenChange}
			artwork={
				<motion.div
					initial={{ opacity: 0, scale: 0.96, y: 12 }}
					animate={{ opacity: 1, scale: 1, y: 0 }}
					transition={MESSAGE_CENTER_DIALOG_SPRING}
					className="flex h-[min(680px,calc(100vh-96px))] w-[min(560px,calc(100vw-48px))] flex-col overflow-hidden rounded-2xl border border-border/50 bg-popover/70 text-popover-foreground shadow-lg outline-none backdrop-blur-2xl supports-backdrop-filter:bg-popover/65"
				>
					<div className="relative flex items-center justify-between px-5 pt-4 pb-3">
						<div className="flex items-center gap-2">
							<span className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/15">
								<span className="icon-[solar--bell-linear] h-3.5 w-3.5 text-primary" />
							</span>
							<DialogPrimitive.Title className="text-[14px] font-semibold text-foreground">
								{title}
							</DialogPrimitive.Title>
						</div>
						<Button type="button" variant="ghost" size="icon-sm" onClick={onClose}>
							<span className="icon-[solar--close-circle-linear] h-4 w-4" />
						</Button>
					</div>
					{tabs}
					{content}
				</motion.div>
			}
		/>
	);
}
