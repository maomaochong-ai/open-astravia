import { useEffect, useId, useState } from "react";

interface DeleteDesignDialogProps {
	name: string;
	title: string;
	description: string;
	confirmHint: string;
	confirmLabel: string;
	cancelLabel: string;
	danger?: boolean;
	busy?: boolean;
	onConfirm(): void;
	onCancel(): void;
}

/** 删除设计的二次确认：必须原样输入项目名，确认按钮才可用。 */
export function DeleteDesignDialog({
	name,
	title,
	description,
	confirmHint,
	confirmLabel,
	cancelLabel,
	danger,
	busy = false,
	onConfirm,
	onCancel,
}: DeleteDesignDialogProps) {
	const inputId = useId();
	const [typed, setTyped] = useState("");
	const matches = typed === name;

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || busy) return;
			event.stopPropagation();
			onCancel();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [busy, onCancel]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop over the gallery
		<div
			className="absolute inset-0 z-50 flex select-text items-center justify-center bg-black/40 px-6"
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			onClick={() => {
				if (!busy) onCancel();
			}}
			onContextMenu={(event) => event.preventDefault()}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: keeps backdrop clicks off the dialog */}
			<div
				className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-2xl"
				role="alertdialog"
				aria-modal="true"
				aria-label={title}
				onClick={(event) => event.stopPropagation()}
			>
				<p className="text-sm font-medium text-foreground">{title}</p>
				<p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
				<label htmlFor={inputId} className="mt-4 block text-xs font-medium text-foreground">
					{confirmHint}
				</label>
				<input
					id={inputId}
					value={typed}
					onChange={(event) => setTyped(event.target.value)}
					autoFocus
					disabled={busy}
					aria-label={confirmHint}
					className="mt-1.5 h-8 w-full rounded-lg border border-border bg-input px-2.5 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
				/>
				<div className="mt-4 flex items-center justify-end gap-1.5">
					<button
						type="button"
						onClick={onCancel}
						disabled={busy}
						className="rounded-lg px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent disabled:opacity-50"
					>
						{cancelLabel}
					</button>
					<button
						type="button"
						disabled={!matches || busy}
						onClick={onConfirm}
						className={`rounded-lg px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 ${
							danger ? "bg-red-500" : "bg-primary"
						}`}
					>
						{confirmLabel}
					</button>
				</div>
			</div>
		</div>
	);
}
