import type { SwarmSkillDocument } from "@preload/api";
import { swarmSkillBee } from "@shared/lib/swarm-skill-bee";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { PixelBee, SWARM_PALETTE } from "@astravia-org/theme-ui/swarm";
import { Button, cn, INPUT_FILL_CLASS, Input, TEXTAREA_FILL_CLASS } from "@astravia-org/ui";
import { Dialog } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** 新建时的初稿；「复制为我的技能」把内置技能的内容带进来。 */
export interface SwarmSkillDraft {
	readonly name: string;
	readonly description: string;
	readonly color: number;
	readonly body: string;
}

/**
 * - create：新建（可带初稿）；
 * - open：打开已有的蜂巢技能。内置的只读，入口换成「复制为我的技能」；用户的可编辑、转为普通技能、删除。
 */
export type SwarmSkillStageTarget =
	| { readonly kind: "create"; readonly draft: SwarmSkillDraft }
	| { readonly kind: "open"; readonly name: string; readonly builtin: boolean };

const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** 主进程的蜂巢技能错误带 `[CODE]` 前缀（swarm-skill-service），按码给出能照着做的提示。 */
function errorCode(message: string): string | null {
	return /\[(SWARM_SKILL_[A-Z]+)\]/.exec(message)?.[1] ?? null;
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

function ColorSwatches({
	value,
	disabled,
	onChange,
}: {
	value: number;
	disabled: boolean;
	onChange: (color: number) => void;
}): JSX.Element {
	const { t } = useTranslation("abilities");
	return (
		<div role="radiogroup" aria-label={t("swarm.stage.colorLabel")} className="grid grid-cols-8 gap-1.5">
			{SWARM_PALETTE.map((color, index) => (
				<button
					key={color}
					type="button"
					role="radio"
					aria-checked={value === index}
					aria-label={t("swarm.stage.colorOption", { index })}
					disabled={disabled}
					onClick={() => onChange(index)}
					className={cn(
						"h-5 w-full outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring",
						value === index ? "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-background" : "hover:scale-105",
					)}
					style={{ backgroundColor: color }}
				/>
			))}
		</div>
	);
}

type Loaded = { status: "loading" } | { status: "ready"; skill: SwarmSkillDocument } | { status: "missing" };

function useSwarmSkillDocument(name: string | null): Loaded {
	const [state, setState] = useState<Loaded>({ status: "loading" });
	useEffect(() => {
		if (!name) return;
		let alive = true;
		void window.astravia.skills.readSwarm(name).then(
			(skill) => {
				if (alive) setState(skill ? { status: "ready", skill } : { status: "missing" });
			},
			() => {
				if (alive) setState({ status: "missing" });
			},
		);
		return () => {
			alive = false;
		};
	}, [name]);
	return state;
}

/**
 * 蜂巢技能舞台：左边是蜜蜂与正文，右边是名字、说明、颜色与操作。
 * 保存直接写入用户技能目录（主进程校验并强制只能由用户调用）；删除走现有卸载，先二次确认。
 */
export function SwarmSkillStage({
	target,
	onCopy,
	onChanged,
	onClose,
}: {
	target: SwarmSkillStageTarget;
	/** 内置技能「复制为我的技能」：换成带初稿的新建。 */
	onCopy: (draft: SwarmSkillDraft) => void;
	onChanged?: () => void;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation(["abilities", "common"]);
	const loaded = useSwarmSkillDocument(target.kind === "open" ? target.name : null);
	const skill = loaded.status === "ready" ? loaded.skill : null;
	const creating = target.kind === "create";
	const readonly = target.kind === "open" && target.builtin;

	const [name, setName] = useState(creating ? target.draft.name : "");
	const [description, setDescription] = useState(creating ? target.draft.description : "");
	const [color, setColor] = useState(creating ? target.draft.color : 0);
	const [body, setBody] = useState(creating ? target.draft.body : "");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [confirmingDelete, setConfirmingDelete] = useState(false);

	useEffect(() => {
		if (!skill) return;
		setName(skill.name);
		setDescription(skill.description);
		setColor(skill.color);
		setBody(skill.body);
	}, [skill]);

	const ready = creating || skill !== null;
	const nameValid = NAME_PATTERN.test(name) && name.length <= NAME_MAX;
	const canSave = ready && !readonly && !pending && nameValid && description.trim() !== "" && body.trim() !== "";
	const bee = readonly
		? swarmSkillBee({ source: "builtin", swarmColor: color })
		: swarmSkillBee({ source: "user", swarmColor: color });

	const run = (task: () => Promise<unknown>): void => {
		setPending(true);
		setError(null);
		void task()
			.then(() => {
				onChanged?.();
				onClose();
			})
			.catch((reason: unknown) => {
				const message = errorText(reason);
				const code = errorCode(message);
				setError(
					code === "SWARM_SKILL_EXISTS"
						? t("abilities:swarm.stage.errors.exists", { name })
						: t("abilities:swarm.stage.errors.generic", { error: message }),
				);
			})
			.finally(() => setPending(false));
	};

	const save = (): void => {
		if (!canSave) return;
		const fields = { name, description: description.trim(), color, body };
		run(() =>
			creating
				? window.astravia.skills.createSwarm(fields)
				: window.astravia.skills.updateSwarm(name, { description: fields.description, color, body }),
		);
	};

	const title = creating
		? t("abilities:swarm.stage.createTitle")
		: readonly
			? (skill?.displayName ?? name)
			: t("abilities:swarm.stage.editTitle");

	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !pending) onClose();
			}}
		>
			<StageDialogContent
				closeLabel={t("common:actions.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div className="flex w-[min(560px,calc(100vw-64px))] flex-col gap-4">
						<div className="flex items-center gap-3">
							{bee ? <PixelBee kind={bee.kind} color={bee.color} size={44} /> : null}
							<span className="truncate font-mono text-[15px] font-semibold text-foreground">
								/{name || t("abilities:swarm.stage.namePlaceholder")}
							</span>
						</div>
						{readonly ? (
							<pre className="max-h-[calc(100vh-220px)] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-secondary px-3 py-2.5 font-mono text-[12px] leading-relaxed text-foreground/85">
								{body}
							</pre>
						) : (
							<textarea
								aria-label={t("abilities:swarm.stage.bodyLabel")}
								value={body}
								disabled={!ready || pending}
								onChange={(event) => setBody(event.target.value)}
								placeholder={t("abilities:swarm.stage.bodyPlaceholder")}
								spellCheck={false}
								className={cn(
									TEXTAREA_FILL_CLASS,
									"h-[min(480px,calc(100vh-220px))] resize-none font-mono leading-relaxed",
								)}
							/>
						)}
					</div>
				}
			>
				<Dialog.Title className="text-[20px] font-semibold text-foreground">{title}</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{readonly ? t("abilities:swarm.stage.readonlyNote") : t("abilities:swarm.stage.description")}
				</Dialog.Description>

				{readonly ? (
					<Button
						type="button"
						variant="primary"
						className="mt-7 w-full"
						disabled={!skill}
						onClick={() =>
							skill &&
							onCopy({
								name: `${skill.name}-copy`,
								description: skill.description,
								color: 0,
								body: skill.body,
							})
						}
					>
						<span aria-hidden className="icon-[solar--copy-linear] h-3.5 w-3.5" />
						{t("abilities:swarm.stage.copy")}
					</Button>
				) : (
					<div className="mt-5 flex flex-col gap-4">
						<Field label={t("abilities:swarm.stage.nameLabel")} hint={t("abilities:swarm.stage.nameHint")}>
							<Input
								value={name}
								disabled={!creating || pending}
								aria-invalid={name !== "" && !nameValid}
								onChange={(event) => {
									setName(event.target.value.trim().toLowerCase());
									setError(null);
								}}
								placeholder={t("abilities:swarm.stage.namePlaceholder")}
								className={cn(INPUT_FILL_CLASS, "font-mono")}
							/>
						</Field>
						<Field label={t("abilities:swarm.stage.descriptionLabel")}>
							<textarea
								rows={3}
								value={description}
								disabled={!ready || pending}
								onChange={(event) => setDescription(event.target.value)}
								placeholder={t("abilities:swarm.stage.descriptionPlaceholder")}
								className={cn(
									TEXTAREA_FILL_CLASS,
									"field-sizing-content max-h-48 min-h-18 resize-none leading-relaxed",
								)}
							/>
						</Field>
						<div className="flex flex-col gap-1.5">
							<span className="text-[12px] font-medium text-foreground">{t("abilities:swarm.stage.colorLabel")}</span>
							<ColorSwatches value={color} disabled={!ready || pending} onChange={setColor} />
						</div>
						<Button type="button" variant="primary" className="mt-1 w-full" disabled={!canSave} onClick={save}>
							{pending && <span aria-hidden className="icon-[solar--refresh-linear] h-3.5 w-3.5 animate-spin" />}
							{t("abilities:swarm.stage.save")}
						</Button>
						{!creating && skill ? (
							<div className="mt-3 flex flex-col gap-2">
								<Button
									type="button"
									variant="field"
									className="w-full"
									disabled={pending}
									title={t("abilities:swarm.stage.convertHint")}
									onClick={() => run(() => window.astravia.skills.convertToRegular(skill.name))}
								>
									{t("abilities:swarm.stage.convert")}
								</Button>
								{confirmingDelete ? (
									<div className="flex flex-col gap-2">
										<p className="text-[12px] leading-relaxed text-muted-foreground">
											{t("abilities:swarm.stage.deleteConfirm", { name: skill.name })}
										</p>
										<div className="flex gap-2">
											<Button
												type="button"
												variant="destructive"
												className="flex-1"
												disabled={pending}
												onClick={() => run(() => window.astravia.skills.deleteSwarm(skill.name))}
											>
												{t("abilities:swarm.stage.deleteConfirmAction")}
											</Button>
											<Button
												type="button"
												variant="field"
												className="flex-1"
												onClick={() => setConfirmingDelete(false)}
											>
												{t("common:actions.cancel")}
											</Button>
										</div>
									</div>
								) : (
									<Button
										type="button"
										variant="ghost"
										className="w-full text-destructive hover:text-destructive"
										disabled={pending}
										onClick={() => setConfirmingDelete(true)}
									>
										{t("abilities:swarm.stage.delete")}
									</Button>
								)}
							</div>
						) : null}
					</div>
				)}

				{error ? (
					<p role="alert" className="mt-4 break-words text-[12px] leading-relaxed text-destructive">
						{error}
					</p>
				) : null}
			</StageDialogContent>
		</Dialog.Root>
	);
}
