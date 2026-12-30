// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { DropdownMenu, DropdownMenuTrigger } from "./dropdown-menu";
import { GlassButton } from "./glass-button";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => document.body.replaceChildren());

async function mount(node: React.ReactNode): Promise<HTMLButtonElement[]> {
	const app = document.body.appendChild(document.createElement("div"));
	await act(async () => createRoot(app).render(node));
	return [...app.querySelectorAll("button")];
}

test("an icon-only button is a circle; with a label it is a pill that truncates", async () => {
	const [icon, pill] = await mount(
		<>
			<GlassButton icon={<i />} title="Settings" />
			<GlassButton icon={<i />} trailing={<b />}>
				Work
			</GlassButton>
		</>,
	);
	expect(icon?.classList.contains("w-7")).toBe(true);
	expect(icon?.classList.contains("h-7")).toBe(true);
	expect(pill?.classList.contains("w-7")).toBe(false);
	expect(pill?.textContent).toBe("Work");
	expect(pill?.querySelector("span")?.classList.contains("truncate")).toBe(true);
	expect(pill?.lastElementChild?.tagName).toBe("B");
});

test("variants follow ButtonGroup: glass has the rim, flat only the fill, ghost neither", async () => {
	const [glass, flat, ghost] = await mount(
		<>
			<GlassButton title="a" />
			<GlassButton title="b" variant="flat" />
			<GlassButton title="c" variant="ghost" />
		</>,
	);
	const look = (button?: HTMLButtonElement) => ({
		fill: button?.classList.contains("bg-foreground/[0.11]"),
		rim: button?.className.includes("dark:shadow-[inset"),
		blur: button?.classList.contains("backdrop-blur-md"),
	});
	expect(look(glass)).toEqual({ fill: true, rim: true, blur: true });
	expect(look(flat)).toEqual({ fill: true, rim: false, blur: false });
	expect(look(ghost)).toEqual({ fill: false, rim: false, blur: false });
});

test("as a menu trigger it keeps the slot that platform styles match on", async () => {
	const [trigger] = await mount(
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<GlassButton title="menu" />
			</DropdownMenuTrigger>
		</DropdownMenu>,
	);
	expect(trigger?.dataset.slot).toBe("glass-button");
	expect(trigger?.getAttribute("aria-haspopup")).toBe("menu");
});
