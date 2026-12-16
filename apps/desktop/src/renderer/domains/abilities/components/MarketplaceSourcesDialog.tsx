import type {
	AddMarketplaceSourceInput,
	MarketplaceSource,
	OpenMarketplaceCatalog,
	UpdateMarketplaceSourceInput,
} from "@preload/api";
import { ScrollFade, StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Button } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MarketplaceSourceForm, type MarketplaceSourceFormValue } from "./MarketplaceSourceForm";
import { MarketplaceSourceRow } from "./MarketplaceSourceRow";

type Editing = { kind: "none" } | { kind: "add" } | { kind: "edit"; id: string };

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 能力来源舞台：左边每个来源一张卡片，右边是说明与「添加来源」；添加、编辑时右列换成表单，列表留在原位。
 * 内置来源保留发行方坐标；所有来源均可独立控制同步策略。
 */
export function MarketplaceSourcesDialog({
	sources,
	catalog,
	refreshing = false,
	onRefresh,
	onAdd,
	onUpdate,
	onRemove,
	onClearCredential,
	onClose,
}: {
	sources: MarketplaceSource[];
	catalog?: OpenMarketplaceCatalog;
	refreshing?: boolean;
	onRefresh: (id: string) => Promise<void>;
	onAdd: (input: AddMarketplaceSourceInput) => Promise<void>;
	onUpdate: (id: string, input: UpdateMarketplaceSourceInput) => Promise<void>;
	onRemove: (id: string) => Promise<void>;
	onClearCredential?: (id: string) => Promise<void>;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const [editing, setEditing] = useState<Editing>({ kind: "none" });
	const [operationPending, setOperationPending] = useState(false);
	const busy = operationPending || refreshing;
	const [error, setError] = useState<string | null>(null);

	const run = (task: Promise<void>, onDone?: () => void): void => {
		setOperationPending(true);
		setError(null);
		void task
			.then(() => onDone?.())
			.catch((reason: unknown) => setError(errorMessage(reason)))
			.finally(() => setOperationPending(false));
	};

	const submitForm = (value: MarketplaceSourceFormValue): void => {
		if (editing.kind === "add") {
			run(
				onAdd({
					repository: value.repository,
					...(value.name ? { name: value.name } : {}),
					...(value.ref ? { ref: value.ref } : {}),
					...(value.credential ? { credential: value.credential } : {}),
				}),
				() => setEditing({ kind: "none" }),
			);
			return;
		}
		if (editing.kind !== "edit") return;
		const source = sources.find((item) => item.id === editing.id);
		if (!source) return;
		run(
			onUpdate(editing.id, {
				...(source.builtin ? {} : value.name ? { name: value.name } : {}),
				...(source.builtin ? {} : value.ref ? { ref: value.ref } : {}),
				...(value.credential ? { credential: value.credential } : {}),
			}),
			() => setEditing({ kind: "none" }),
		);
	};

	const editingSource = editing.kind === "edit" ? sources.find((source) => source.id === editing.id) : undefined;
	const formOpen = editing.kind === "add" || editingSource !== undefined;

	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !busy) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("common:actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="flex max-h-[calc(100vh-112px)] w-[min(440px,calc(100vw-64px))] flex-col">
						<ScrollFade edges="both" fadeSize={32} className="min-h-0 flex-1 overflow-y-auto p-1.5">
							{sources.length === 0 ? (
								<p className="px-1 py-3 text-[13px] text-muted-foreground/70">{t("abilities:sources.empty")}</p>
							) : (
								<ul className="flex flex-col gap-2">
									{sources.map((source) => (
										<MarketplaceSourceRow
											key={source.id}
											source={source}
											snapshot={catalog?.snapshots.find((snapshot) => snapshot.sourceId === source.id)}
											failed={catalog?.failedSourceIds.includes(source.id) ?? false}
											busy={busy}
											onRefresh={() => run(onRefresh(source.id))}
											onAutoUpdate={(autoUpdate) => run(onUpdate(source.id, { autoUpdate }))}
											onToggle={(enabled) => run(onUpdate(source.id, { enabled }))}
											onEdit={() => setEditing({ kind: "edit", id: source.id })}
											onRemove={() => run(onRemove(source.id))}
											onClearCredential={() => run(onClearCredential?.(source.id) ?? Promise.resolve())}
										/>
									))}
								</ul>
							)}
						</ScrollFade>
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold text-foreground">
					{editing.kind === "add"
						? t("abilities:sources.form.addTitle")
						: editingSource
							? t("abilities:sources.form.editTitle")
							: t("abilities:sources.dialog.title")}
				</Dialog.Title>
				{/* 填表时说明只留给读屏，右列让给表单。 */}
				<Dialog.Description
					className={formOpen ? "sr-only" : "mt-2 text-[13px] leading-relaxed text-muted-foreground"}
				>
					{t("abilities:sources.dialog.description")}
				</Dialog.Description>

				{formOpen ? (
					<MarketplaceSourceForm
						key={editingSource?.id ?? "add"}
						mode={editingSource ? "edit" : "add"}
						initial={
							editingSource && {
								repository: editingSource.repository,
								name: editingSource.name,
								ref: editingSource.ref,
								credential: "",
							}
						}
						immutableMetadata={editingSource?.builtin}
						submitting={busy}
						onSubmit={submitForm}
						onCancel={() => setEditing({ kind: "none" })}
					/>
				) : (
					<Button
						type="button"
						variant="field"
						className="mt-7 w-full"
						disabled={busy}
						onClick={() => setEditing({ kind: "add" })}
					>
						<span aria-hidden className="icon-[solar--add-circle-linear] h-3.5 w-3.5" />
						{t("abilities:sources.actions.add")}
					</Button>
				)}

				{error ? (
					<p role="alert" className="mt-4 break-words text-[12px] leading-relaxed text-destructive">
						{t("abilities:sources.error", { error })}
					</p>
				) : null}
			</StageDialogContent>
		</Dialog.Root>
	);
}
