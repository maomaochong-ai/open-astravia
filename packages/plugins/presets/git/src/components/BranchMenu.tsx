import { useTranslation } from "@astravia-org/plugin-sdk";
import { DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@astravia-org/ui";
import type { KeyboardEvent, ReactNode } from "react";
import { useRef, useState } from "react";
import type { BranchRef, GraphScope } from "../git/types";

const SCOPES = ["local", "remote"] as const;

/** Up to this many branches fit the menu without scrolling, so there is nothing to search for. */
const SEARCH_THRESHOLD = 8;

/**
 * Menu values carry the scope, so local `dev` and remote `origin/dev` never
 * collide; an empty name (`local:`) stands for every branch of the scope.
 */
export function branchValue(scope: GraphScope, name: string | null): string {
	return `${scope}:${name ?? ""}`;
}

function parseBranchValue(value: string): { scope: GraphScope; name: string | null } {
	const split = value.indexOf(":");
	return { scope: value.slice(0, split) as GraphScope, name: value.slice(split + 1) || null };
}

interface BranchMenuProps {
	value: string;
	branches: Record<GraphScope, readonly BranchRef[]>;
	/** Offers "every branch" at the top of each scope. */
	allLabels?: Record<GraphScope, string>;
	/** Items under the branches; they stay in view while the branches scroll. */
	footer?: ReactNode;
	onPick: (scope: GraphScope, name: string | null) => void;
}

/** The branches of both scopes with the current one ticked; shared by the branch switcher and the history filter. */
export function BranchMenuContent({ align = "start", ...props }: BranchMenuProps & { align?: "start" | "end" }): JSX.Element {
	return (
		<DropdownMenuContent align={align} data-astravia-plugin-root="git" className="w-64">
			{/* 单独一个组件：菜单关闭即卸载，下次打开时搜索词是空的。 */}
			<BranchMenuBody {...props} />
		</DropdownMenuContent>
	);
}

function BranchMenuBody({ value, branches, allLabels, footer, onPick }: BranchMenuProps): JSX.Element {
	const { t } = useTranslation();
	const [query, setQuery] = useState("");
	const bodyRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	const needle = query.trim().toLowerCase();
	const groups = SCOPES.map((scope) => ({
		scope,
		all: needle ? undefined : allLabels?.[scope],
		names: branches[scope].map(({ name }) => name).filter((name) => name.toLowerCase().includes(needle)),
	})).filter(({ all, names }) => all || names.length > 0);
	const searchable = branches.local.length + branches.remote.length > SEARCH_THRESHOLD;

	const options = (): HTMLElement[] => [...(bodyRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];

	const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		if (event.key === "Escape" || event.key === "Tab") return;
		// 其余按键留给输入框，不让菜单当成「按首字母跳转」。
		event.stopPropagation();
		if (event.nativeEvent.isComposing) return;
		if (event.key === "ArrowDown") {
			event.preventDefault();
			options()[0]?.focus();
		} else if (event.key === "Enter" && needle) {
			event.preventDefault();
			options()[0]?.click();
		}
	};

	// 鼠标划过菜单项会把焦点带走；接着打字时交还给搜索框，这个字符也会落进去。
	const onKeyDownCapture = (event: KeyboardEvent): void => {
		const input = inputRef.current;
		if (!input || event.target === input || event.metaKey || event.ctrlKey || event.altKey) return;
		if (event.key.length !== 1 || event.key === " ") return;
		event.stopPropagation();
		input.focus();
	};

	return (
		<div ref={bodyRef} onKeyDownCapture={onKeyDownCapture}>
			{searchable && (
				<>
					<div className="flex h-7 items-center gap-2 px-2">
						<span aria-hidden className="icon-[solar--magnifer-linear] size-3.5 shrink-0 text-muted-foreground" />
						<input
							ref={inputRef}
							// biome-ignore lint/a11y/noAutofocus: opening the menu is asking to pick a branch.
							autoFocus
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							onKeyDown={onInputKeyDown}
							placeholder={t("branch.search")}
							aria-label={t("branch.search")}
							className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
						/>
					</div>
					<DropdownMenuSeparator />
				</>
			)}
			{/* 高度限在里层：菜单外壳的最大高度由宿主样式决定，插件的类盖不过它。 */}
			<div className="max-h-[min(280px,45vh)] overflow-y-auto overscroll-contain">
				<DropdownMenuRadioGroup
					value={value}
					onValueChange={(next) => {
						const { scope, name } = parseBranchValue(next);
						onPick(scope, name);
					}}
				>
					{groups.map(({ scope, all, names }) => (
						<div key={scope}>
							<DropdownMenuLabel>{t(scope === "local" ? "branch.scopeLocal" : "branch.scopeRemote")}</DropdownMenuLabel>
							{all && <DropdownMenuRadioItem value={branchValue(scope, null)}>{all}</DropdownMenuRadioItem>}
							{names.map((name) => (
								<DropdownMenuRadioItem key={name} value={branchValue(scope, name)} title={name}>
									<span className="min-w-0 truncate">{name}</span>
								</DropdownMenuRadioItem>
							))}
						</div>
					))}
				</DropdownMenuRadioGroup>
				{needle && groups.length === 0 && <div className="px-2 py-3 text-center text-[12px] text-muted-foreground">{t("branch.noMatch")}</div>}
			</div>
			{footer && (
				<>
					<DropdownMenuSeparator />
					{footer}
				</>
			)}
		</div>
	);
}
