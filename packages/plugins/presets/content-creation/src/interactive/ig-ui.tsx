import {
	cloneElement,
	createContext,
	type CSSProperties,
	type ReactElement,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";

function cx(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "plain";
type ButtonSize = "xs" | "sm" | "md" | "lg";

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	icon?: ReactNode;
	iconAfter?: ReactNode;
	loading?: boolean;
	children?: ReactNode;
}

export function Button({
	variant = "primary",
	size = "md",
	icon,
	iconAfter,
	loading = false,
	className,
	children,
	type,
	disabled,
	...rest
}: ButtonProps) {
	return (
		<button
			type={type ?? "button"}
			disabled={disabled || loading}
			className={cx("ig-btn", `ig-btn-${variant}`, `ig-btn-${size}`, loading && "is-loading", className)}
			{...rest}
		>
			{loading ? <span className="ig-spinner" aria-hidden /> : icon}
			{children}
			{iconAfter}
		</button>
	);
}

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	icon?: ReactNode;
	loading?: boolean;
}

export function IconButton({
	variant = "ghost",
	size = "md",
	icon,
	loading = false,
	className,
	type,
	disabled,
	...rest
}: IconButtonProps) {
	return (
		<button
			type={type ?? "button"}
			disabled={disabled || loading}
			className={cx("ig-icon-btn", `ig-btn-${variant}`, `ig-btn-${size}`, className)}
			{...rest}
		>
			{icon}
		</button>
	);
}

export interface BadgeProps {
	variant?: "neutral" | "success" | "warning" | "danger" | "info";
	dot?: boolean;
	count?: number;
	label?: string;
	size?: "sm" | "md";
	className?: string;
	children?: ReactNode;
}

export function Badge({ variant = "neutral", dot, count, label, size, className, children }: BadgeProps) {
	if (dot && count === undefined && children === undefined) {
		return (
			<span
				className={cx("ig-badge-dot", `ig-badge-${variant}`, className)}
				aria-label={label}
				role={label ? "img" : undefined}
				data-variant={variant}
			/>
		);
	}
	return (
		<span
			className={cx("ig-badge", `ig-badge-${variant}`, size === "sm" && "ig-badge-sm", className)}
			aria-label={label}
		>
			{dot ? <span className={cx("ig-badge-dot", `ig-badge-${variant}`)} aria-hidden /> : null}
			{count !== undefined ? count : children}
		</span>
	);
}

export function Divider({
	orientation = "horizontal",
	className,
	style,
}: {
	orientation?: "horizontal" | "vertical";
	className?: string;
	style?: CSSProperties;
}) {
	return (
		<span
			role="separator"
			aria-orientation={orientation}
			className={cx("ig-divider", orientation === "vertical" ? "ig-divider-v" : "ig-divider-h", className)}
			style={style}
		/>
	);
}

interface DropdownContextValue {
	open: boolean;
	toggle: () => void;
	close: () => void;
}

const DropdownContext = createContext<DropdownContextValue | null>(null);

export function Dropdown({ children }: { children: ReactNode }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown, true);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);
	return (
		<DropdownContext.Provider value={{ open, toggle: () => setOpen((value) => !value), close: () => setOpen(false) }}>
			<div className="ig-dropdown" ref={rootRef}>
				{children}
			</div>
		</DropdownContext.Provider>
	);
}

function useDropdown(): DropdownContextValue {
	return useContext(DropdownContext) ?? { open: false, toggle: () => undefined, close: () => undefined };
}

export function DropdownTrigger({
	render,
	children,
}: {
	render?: ReactElement<Record<string, unknown>>;
	children?: ReactNode;
}) {
	const { open, toggle } = useDropdown();
	const handleClick = (event: React.MouseEvent) => {
		const existing = render?.props.onClick as ((event: React.MouseEvent) => void) | undefined;
		existing?.(event);
		toggle();
	};
	if (render) {
		return cloneElement(render, {
			onClick: handleClick,
			"aria-expanded": open,
			"aria-haspopup": "menu",
		} as Record<string, unknown>);
	}
	return (
		<button
			type="button"
			className="ig-btn ig-btn-ghost ig-btn-sm"
			onClick={handleClick}
			aria-expanded={open}
			aria-haspopup="menu"
		>
			{children}
		</button>
	);
}

export function DropdownContent({
	children,
	placement = "bottom-start",
	className,
	container: _container,
	positionerClassName: _positionerClassName,
}: {
	children: ReactNode;
	placement?: string;
	className?: string;
	container?: unknown;
	positionerClassName?: string;
}) {
	const { open } = useDropdown();
	const sub = useContext(DropdownSubContext);
	const visible = sub ? sub.open && open : open;
	if (!visible) return null;
	return (
		<div
			className={cx("ig-dropdown-content", sub && "ig-dropdown-sub-content", className)}
			data-placement={sub ? "right-start" : placement}
			role="menu"
		>
			{children}
		</div>
	);
}

export function DropdownGroup({ children }: { children: ReactNode }) {
	return <div className="ig-dropdown-group">{children}</div>;
}

export function DropdownGroupLabel({
	children,
	...rest
}: { children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
	return (
		<div className="ig-dropdown-group-label" {...rest}>
			{children}
		</div>
	);
}

export function DropdownItem({
	icon,
	shortcut,
	children,
	onClick,
	disabled,
	...rest
}: {
	icon?: ReactNode;
	shortcut?: string;
	children?: ReactNode;
	onClick?: () => void;
	disabled?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	const { close } = useDropdown();
	return (
		<button
			type="button"
			role="menuitem"
			className="ig-dropdown-item"
			disabled={disabled}
			{...rest}
			onClick={() => {
				onClick?.();
				close();
			}}
		>
			{icon}
			<span className="ig-dropdown-item-label">{children}</span>
			{shortcut ? <span className="ig-dropdown-shortcut">{shortcut}</span> : null}
		</button>
	);
}

export function DropdownSeparator() {
	return <div className="ig-dropdown-sep" role="separator" />;
}

const DropdownSubContext = createContext<{ open: boolean; toggle: () => void } | null>(null);

export function DropdownSub({ children }: { children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<DropdownSubContext.Provider value={{ open, toggle: () => setOpen((v) => !v) }}>
			<div className="ig-dropdown-sub">{children}</div>
		</DropdownSubContext.Provider>
	);
}

export function DropdownSubTrigger({
	icon,
	children,
	...rest
}: { icon?: ReactNode; children?: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	const sub = useContext(DropdownSubContext);
	return (
		<button
			type="button"
			className="ig-dropdown-item"
			aria-expanded={sub?.open ?? false}
			{...rest}
			onClick={(event) => {
				rest.onClick?.(event);
				sub?.toggle();
			}}
		>
			{icon}
			<span className="ig-dropdown-item-label">{children}</span>
			<span className="ig-dropdown-caret" aria-hidden>
				›
			</span>
		</button>
	);
}

export interface SelectDropdownOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export function SelectDropdown({
	value,
	options,
	onValueChange,
	ariaLabel,
	label,
	testId,
	disabled,
	placeholder,
	style,
	size,
	variant: _variant,
	menuStyle: _menuStyle,
	placement: _placement,
}: {
	value: string;
	options: SelectDropdownOption[];
	onValueChange: (value: string) => void;
	ariaLabel?: string;
	label?: string;
	testId?: string;
	disabled?: boolean;
	placeholder?: string;
	style?: CSSProperties;
	size?: "sm" | "md";
	variant?: string;
	menuStyle?: CSSProperties;
	placement?: string;
}) {
	const hasEmpty = options.some((option) => option.value === "");
	return (
		<select
			className={cx("ig-select", size === "sm" && "ig-select-sm")}
			aria-label={ariaLabel ?? label}
			data-testid={testId}
			value={value}
			disabled={disabled}
			style={style}
			onChange={(event) => onValueChange(event.target.value)}
		>
			{placeholder && !hasEmpty ? (
				<option value="" disabled hidden>
					{placeholder}
				</option>
			) : null}
			{options.map((option) => (
				<option key={option.value} value={option.value} disabled={option.disabled}>
					{option.label}
				</option>
			))}
		</select>
	);
}

export function Slider({
	label,
	min,
	max,
	step,
	value,
	onPreview,
	onCommit,
	disabled,
	className,
}: {
	label: string;
	min: number;
	max: number;
	step?: number;
	value: number;
	onPreview?: (value: number) => void;
	onCommit?: (value: number) => void;
	disabled?: boolean;
	className?: string;
}) {
	return (
		<input
			type="range"
			className={cx("ig-slider", className)}
			aria-label={label}
			min={min}
			max={max}
			step={step ?? "any"}
			value={value}
			disabled={disabled}
			onChange={(event) => {
				const next = Number(event.target.value);
				onPreview?.(next);
				onCommit?.(next);
			}}
		/>
	);
}
