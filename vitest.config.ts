import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Astravia places managed worktrees under `.astravia/worktrees/`; exclude them so
		// root Vitest runs never discover and multiply tests across checked-out worktrees.
		exclude: [...configDefaults.exclude, ".astravia/**"],
	},
});
