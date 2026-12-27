import { SettingRow, settingRowDividerClass } from "@astravia-org/theme-ui/settings";
import { Button, cn, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { useId, useRef, useState } from "react";

export interface EditableEntryListLabels {
	/** The button's visible text; `addLabel` says what it adds. */
	readonly add: string;
	readonly locked: string;
	readonly edit: (entry: string) => string;
	readonly remove: (entry: string) => string;
	readonly save: string;
	readonly cancel: string;
}

export interface EditableEntryListProps {
	readonly title: string;
	readonly description: string;
	readonly addLabel: string;
	readonly placeholder: string;
	readonly labels: EditableEntryListLabels;
	/** Entries that are always there: listed first, neither edited nor removed. */
	readonly lockedEntries?: readonly string[];
	readonly entries: readonly string[];
	/** Saves a new entry, or `replacing` in place. Returns why it was refused; the draft then stays to be corrected. */
	readonly onSave: (entry: string, replacing: string | null) => string | null | Promise<string | null>;
	readonly onRemove: (entry: string) => void;
	/** A picker that fills the draft, for entries nobody wants to type out; null when the user backs out. */
	readonly browse?: EntryBrowse;
}

export interface EntryBrowse {
	readonly label: string;
	readonly pick: () => Promise<string | null>;
}

/** Which row is an input: an existing entry, or the new one at the end. */
type Editing = { readonly entry: string | null };

/** A setting that is a list of short texts, one per row, each edited where it stands. */
export function EditableEntryList({
	title,
	description,
	addLabel,
	placeholder,
	labels,
	lockedEntries = [],
	entries,
	onSave,
	onRemove,
	browse,
}: EditableEntryListProps): JSX.Element {
	const [editing, setEditing] = useState<Editing | null>(null);
	const addRef = useRef<HTMLButtonElement>(null);
	// The row that had focus is gone after saving or removing; from here Enter adds the next entry.
	const focusAdd = () => requestAnimationFrame(() => addRef.current?.focus());
	const close = () => {
		setEditing(null);
		focusAdd();
	};
	const editor = (entry: string | null) => (
		<EntryEditor
			label={entry === null ? addLabel : labels.edit(entry)}
			initial={entry ?? ""}
			placeholder={placeholder}
			labels={labels}
			browse={browse}
			onSave={async (draft) => {
				const problem = draft === entry ? null : await onSave(draft, entry);
				if (problem === null) close();
				return problem;
			}}
			onCancel={close}
		/>
	);
	const empty = lockedEntries.length + entries.length === 0 && editing === null;
	return (
		<div className={cn("relative", settingRowDividerClass)}>
			<SettingRow title={title} description={description} border={false}>
				<Button
					ref={addRef}
					variant="field"
					size="sm"
					aria-label={addLabel}
					disabled={editing !== null}
					onClick={() => setEditing({ entry: null })}
				>
					<span className="icon-[solar--add-circle-linear] size-3.5" aria-hidden="true" />
					{labels.add}
				</Button>
			</SettingRow>
			{empty ? null : (
				<ul aria-label={title} className="flex flex-col px-2 pb-2">
					{lockedEntries.map((entry) => (
						<li key={entry} className="flex min-h-8 items-center gap-2 px-2">
							<EntryText text={entry} muted />
							<span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
								<span className="icon-[solar--lock-keyhole-minimalistic-linear] size-3" aria-hidden="true" />
								{labels.locked}
							</span>
						</li>
					))}
					{entries.map((entry) =>
						editing?.entry === entry ? (
							<li key={entry}>{editor(entry)}</li>
						) : (
							<li
								key={entry}
								className="flex min-h-8 items-center gap-2 rounded-lg pr-1 pl-2 transition-colors hover:bg-accent/30"
							>
								<EntryText text={entry} />
								<div className="flex shrink-0 items-center gap-0.5">
									<Button
										variant="ghost"
										size="icon-xs"
										title={labels.edit(entry)}
										aria-label={labels.edit(entry)}
										disabled={editing !== null}
										onClick={() => setEditing({ entry })}
									>
										<span className="icon-[solar--pen-2-linear] size-3.5" aria-hidden="true" />
									</Button>
									<Button
										variant="ghost"
										size="icon-xs"
										className="hover:text-destructive"
										title={labels.remove(entry)}
										aria-label={labels.remove(entry)}
										disabled={editing !== null}
										onClick={() => {
											onRemove(entry);
											focusAdd();
										}}
									>
										<span className="icon-[solar--trash-bin-trash-linear] size-3.5" aria-hidden="true" />
									</Button>
								</div>
							</li>
						),
					)}
					{editing?.entry === null ? <li>{editor(null)}</li> : null}
				</ul>
			)}
		</div>
	);
}

function EntryText({ text, muted = false }: { text: string; muted?: boolean }): JSX.Element {
	return (
		<code
			className={cn(
				"min-w-0 flex-1 py-1.5 font-mono text-[12px] leading-5 break-all",
				muted ? "text-muted-foreground" : "text-foreground",
			)}
		>
			{text}
		</code>
	);
}

function EntryEditor({
	label,
	initial,
	placeholder,
	labels,
	browse,
	onSave,
	onCancel,
}: {
	label: string;
	initial: string;
	placeholder: string;
	labels: EditableEntryListLabels;
	browse?: EntryBrowse;
	onSave: (entry: string) => Promise<string | null>;
	onCancel: () => void;
}): JSX.Element {
	const [draft, setDraft] = useState(initial);
	const [problem, setProblem] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const problemId = useId();
	const entry = draft.trim();
	const submit = async () => {
		if (!entry || saving) return;
		setSaving(true);
		try {
			setProblem(await onSave(entry));
		} finally {
			setSaving(false);
		}
	};
	return (
		<form
			className="flex flex-col gap-1 py-0.5"
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<div className="flex items-center gap-1.5">
				<Input
					// biome-ignore lint/a11y/noAutofocus: the row opens because the user asked to type here.
					autoFocus
					aria-label={label}
					aria-invalid={problem !== null}
					aria-describedby={problem ? problemId : undefined}
					placeholder={placeholder}
					className={cn(INPUT_FILL_CLASS, "px-2 font-mono")}
					value={draft}
					spellCheck={false}
					autoCapitalize="off"
					onChange={(event) => {
						setDraft(event.target.value);
						setProblem(null);
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing) return;
						if (event.key === "Escape") {
							event.stopPropagation();
							onCancel();
						}
					}}
				/>
				{browse ? (
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						title={browse.label}
						aria-label={browse.label}
						onClick={async () => {
							const picked = await browse.pick();
							if (picked === null) return;
							setDraft(picked);
							setProblem(null);
						}}
					>
						<span className="icon-[mdi--folder-outline] size-3.5" aria-hidden="true" />
					</Button>
				) : null}
				<Button type="button" variant="ghost" size="sm" onClick={onCancel}>
					{labels.cancel}
				</Button>
				<Button type="submit" variant="field" size="sm" disabled={!entry || saving}>
					{labels.save}
				</Button>
			</div>
			{problem ? (
				<p id={problemId} role="alert" className="px-2 text-[11px] text-destructive">
					{problem}
				</p>
			) : null}
		</form>
	);
}
