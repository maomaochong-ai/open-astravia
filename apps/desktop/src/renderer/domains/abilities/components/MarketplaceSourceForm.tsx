import { Button, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

export interface MarketplaceSourceFormValue {
	repository: string;
	name: string;
	ref: string;
	credential: string;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): JSX.Element {
	return (
		<label className="flex flex-col gap-1.5">
			<span className="text-[12px] font-medium text-foreground">{label}</span>
			{children}
			{hint ? <span className="text-[11px] leading-relaxed text-muted-foreground">{hint}</span> : null}
		</label>
	);
}

/** 舞台右列里新增 / 编辑来源共用的表单，标题由舞台给；编辑时仓库地址固定（改仓库等于换一个来源）。 */
export function MarketplaceSourceForm({
	mode,
	initial,
	immutableMetadata = false,
	submitting,
	onSubmit,
	onCancel,
}: {
	mode: "add" | "edit";
	initial?: MarketplaceSourceFormValue;
	immutableMetadata?: boolean;
	submitting: boolean;
	onSubmit: (value: MarketplaceSourceFormValue) => void;
	onCancel: () => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const [repository, setRepository] = useState(initial?.repository ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [ref, setRef] = useState(initial?.ref ?? "main");
	const [credential, setCredential] = useState("");

	const submit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (submitting || !repository.trim()) return;
		onSubmit({ repository: repository.trim(), name: name.trim(), ref: ref.trim(), credential: credential.trim() });
	};

	return (
		<form onSubmit={submit} className="mt-5 flex flex-col gap-4">
			<Field label={t("abilities:sources.form.repositoryLabel")}>
				<Input
					autoFocus={mode === "add"}
					value={repository}
					disabled={submitting || mode === "edit"}
					onChange={(event) => setRepository(event.target.value)}
					placeholder={t("abilities:sources.form.repositoryPlaceholder")}
					className={INPUT_FILL_CLASS}
				/>
			</Field>
			<Field label={t("abilities:sources.form.nameLabel")}>
				<Input
					value={name}
					disabled={submitting || immutableMetadata}
					onChange={(event) => setName(event.target.value)}
					placeholder={t("abilities:sources.form.namePlaceholder")}
					className={INPUT_FILL_CLASS}
				/>
			</Field>
			<Field label={t("abilities:sources.form.refLabel")}>
				<Input
					value={ref}
					disabled={submitting || immutableMetadata}
					onChange={(event) => setRef(event.target.value)}
					placeholder={t("abilities:sources.form.refPlaceholder")}
					className={INPUT_FILL_CLASS}
				/>
			</Field>
			<Field
				label={t("abilities:sources.form.credentialLabel")}
				hint={t("abilities:sources.form.credentialHint")}
			>
				<Input
					type="password"
					autoComplete="off"
					value={credential}
					disabled={submitting}
					onChange={(event) => setCredential(event.target.value)}
					placeholder={t("abilities:sources.form.credentialPlaceholder")}
					className={INPUT_FILL_CLASS}
				/>
			</Field>
			<div className="mt-1 flex flex-col gap-2">
				<Button type="submit" variant="primary" className="w-full" disabled={submitting || !repository.trim()}>
					{submitting && <span aria-hidden className="icon-[solar--refresh-linear] h-3.5 w-3.5 animate-spin" />}
					{mode === "add" ? t("abilities:sources.form.submitAdd") : t("abilities:sources.form.submitEdit")}
				</Button>
				<Button type="button" variant="field" className="w-full" disabled={submitting} onClick={onCancel}>
					{t("common:actions.cancel")}
				</Button>
			</div>
		</form>
	);
}
