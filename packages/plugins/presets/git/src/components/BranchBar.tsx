import { useTranslation } from "@astravia-org/plugin-sdk";
import {
	Button,
	ButtonGroupItem,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DropdownMenu,
	DropdownMenuItem,
	DropdownMenuTrigger,
	Input,
} from "@astravia-org/ui";
import { useCallback, useEffect, useState } from "react";
import { listBranches } from "../git/log";
import { checkoutBranch, createBranch, currentBranch } from "../git/run";
import { emitRefreshSignal, notifyError, onRefreshSignal } from "../git/runtime";
import type { BranchRef } from "../git/types";
import { BranchMenuContent, branchValue } from "./BranchMenu";
import { BranchIcon } from "./icons";

/** Branch names git itself rejects; validated up front for a clearer message. */
export function invalidBranchName(name: string, existing: readonly string[]): "empty" | "chars" | "taken" | null {
	const trimmed = name.trim();
	if (trimmed.length === 0) return "empty";
	if (/[\s~^:?*[\\]/.test(trimmed) || trimmed.startsWith("-") || trimmed.endsWith(".") || trimmed.includes(".."))
		return "chars";
	if (existing.includes(trimmed)) return "taken";
	return null;
}

/**
 * Current branch plus the switcher, in the panel's top bar. Renders an item
 * for the `ButtonGroup` it sits in.
 *
 * "Which branch am I on" is more basic than anything else in this panel and was
 * previously nowhere to be found in it.
 */
export function BranchBar({ root }: { root: string }): JSX.Element {
	const { t } = useTranslation();
	const [branch, setBranch] = useState<string | null>(null);
	const [locals, setLocals] = useState<BranchRef[]>([]);
	const [remotes, setRemotes] = useState<BranchRef[]>([]);
	const [creating, setCreating] = useState(false);
	const [newName, setNewName] = useState("");
	const [busy, setBusy] = useState(false);

	const reload = useCallback(() => {
		void currentBranch(root)
			.then(setBranch)
			.catch(() => setBranch(null));
		void listBranches(root, "local")
			.then(setLocals)
			.catch(() => setLocals([]));
		void listBranches(root, "remote")
			.then(setRemotes)
			.catch(() => setRemotes([]));
	}, [root]);

	useEffect(() => {
		reload();
		return onRefreshSignal(reload);
	}, [reload]);

	const run = useCallback(
		(task: () => Promise<void>) => {
			setBusy(true);
			task()
				.then(() => emitRefreshSignal())
				// 切换失败最常见的原因是本地改动会被覆盖，git 的原话已经说清，附上一句该怎么办。
				.catch((err: unknown) =>
					notifyError(
						`${err instanceof Error ? err.message : String(err)}\n\n${t("branch.switchFailedHint")}`,
						err,
					),
				)
				.finally(() => setBusy(false));
		},
		[t],
	);

	// 切换分支是可逆操作，不加确认弹窗，失败时直接把 git 的原话摆出来。
	const switchTo = (name: string): void => run(() => checkoutBranch(root, name));

	const nameError = invalidBranchName(
		newName,
		locals.map((item) => item.name),
	);

	const submitCreate = (): void => {
		if (nameError) return;
		const name = newName.trim();
		setCreating(false);
		setNewName("");
		run(() => createBranch(root, name));
	};

	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<ButtonGroupItem
						icon={<BranchIcon className="size-3.5" />}
						label={<span className="block max-w-[140px] truncate @max-[520px]:max-w-[72px]">{branch ?? t("branch.detached")}</span>}
						disabled={busy}
						title={t("branch.switch")}
						className="px-2.5 text-[12px]"
					/>
				</DropdownMenuTrigger>
				<BranchMenuContent
					align="end"
					value={branchValue("local", branch)}
					branches={{ local: locals, remote: remotes }}
					footer={
						<DropdownMenuItem onSelect={() => setCreating(true)}>
							<span aria-hidden className="icon-[solar--add-circle-linear] size-3.5" />
							{t("branch.create")}
						</DropdownMenuItem>
					}
					onPick={(_scope, name) => name && name !== branch && switchTo(name)}
				/>
			</DropdownMenu>

			<Dialog open={creating} onOpenChange={(open) => !open && setCreating(false)}>
				<DialogContent data-astravia-plugin-root="git" className="max-w-sm">
					<DialogHeader>
						<DialogTitle>{t("branch.createTitle")}</DialogTitle>
						<DialogDescription>{t("branch.createDescription")}</DialogDescription>
					</DialogHeader>
					<Input
						value={newName}
						autoFocus
						placeholder={t("branch.namePlaceholder")}
						onChange={(event) => setNewName(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") submitCreate();
						}}
					/>
					{newName.trim().length > 0 && nameError && (
						<p className="text-[11px] text-rose-500">{t(`branch.error.${nameError}`)}</p>
					)}
					<DialogFooter>
						<Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>
							{t("confirm.cancel")}
						</Button>
						<Button type="button" size="sm" disabled={nameError !== null} onClick={submitCreate}>
							{t("branch.createConfirm")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
