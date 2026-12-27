// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BranchSelector } from "../src/components/graph/BranchSelector";

vi.mock("@astravia-org/plugin-sdk", () => ({ useTranslation: () => ({ t: (key: string) => key, locale: "en" }) }));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("picks a branch, or all branches of a scope, from one dropdown", async () => {
	Element.prototype.scrollIntoView = vi.fn();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	const onChange = vi.fn();
	const branches = { local: [{ name: "feat/a:b", head: "1" }], remote: [{ name: "origin/dev", head: "2" }] };
	render(<BranchSelector selection={{ scope: "local", branch: null }} branches={branches} onChange={onChange} />);
	const pick = async (name: string): Promise<void> => {
		fireEvent.keyDown(screen.getByTitle("branch.placeholder"), { key: "Enter" });
		fireEvent.click(await screen.findByRole("menuitemradio", { name }));
	};

	expect(screen.getByTitle("branch.placeholder").textContent).toBe("branch.all");
	await pick("feat/a:b");
	expect(onChange).toHaveBeenLastCalledWith({ scope: "local", branch: "feat/a:b" });
	await pick("branch.allRemote");
	expect(onChange).toHaveBeenLastCalledWith({ scope: "remote", branch: null });
	await pick("origin/dev");
	expect(onChange).toHaveBeenLastCalledWith({ scope: "remote", branch: "origin/dev" });
});
