// @vitest-environment jsdom
import { abilityUpdateCountAtom } from "@shared/store/atoms";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	useMatches: () => [{ pathname: "/" }],
	useNavigate: () => async () => undefined,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../../plugins/runtime/plugin-i18n", () => ({ usePluginTextResolver: () => (_: string, raw: string) => raw }));
vi.mock("../../hooks/useNewChatNavigation", () => ({ useNewChatNavigation: () => () => undefined }));

import { useSidebarModel } from "./useSidebarModel";

afterEach(() => localStorage.clear());

it("shows how many extensions can be updated on the abilities entry, and nothing when there are none", () => {
	const store = createStore();
	const { result } = renderHook(() => useSidebarModel({ onCollapse: () => undefined }), {
		wrapper: ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>,
	});
	const badge = () => result.current.navItems.find((item) => item.key === "/abilities")?.badge;
	expect(badge()).toBeUndefined();

	act(() => store.set(abilityUpdateCountAtom, 3));
	expect(badge()).toEqual({ kind: "count", count: 3, tone: "warning" });

	act(() => store.set(abilityUpdateCountAtom, 0));
	expect(badge()).toBeUndefined();
});
