import { Button } from "@shared/components/ui/button";
import { redeemCode } from "@shared/lib/api";
import { subscriptionStatusAtom } from "@shared/store/auth-atoms";
import { useSetAtom } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * 账户页的兑换码入口（ADR-0065）：输入一次性兑换码，为所在组织增加月度额度/成本预算。
 * 成功后重新拉一次订阅状态，让「套餐与用量」卡片即时反映新的上限。
 */
export function RedeemCodeCard(): JSX.Element {
	const { t } = useTranslation("settings");
	const setSubscriptionStatus = useSetAtom(subscriptionStatusAtom);
	const [code, setCode] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");

	const submit = async (): Promise<void> => {
		const trimmed = code.trim();
		if (trimmed === "") {
			setError(t("redeemEmpty"));
			setMessage("");
			return;
		}
		if (busy) return;
		setBusy(true);
		setError("");
		setMessage("");
		try {
			const result = await redeemCode(trimmed);
			const parts: string[] = [];
			if (result.granted.quotaTokens > 0) parts.push(`${result.granted.quotaTokens.toLocaleString()} token`);
			if (result.granted.budgetCost > 0) parts.push(`${result.granted.budgetCost.toFixed(2)} 成本预算`);
			setMessage(t("redeemSuccess", { amount: parts.join(" + ") || "—" }));
			setCode("");
			void window.astravia.subscription
				.getStatus()
				.then((status) => {
					if (status.status) setSubscriptionStatus(status.status);
				})
				.catch(() => undefined);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	return (
		<section data-redeem-card className="mt-4 rounded-2xl bg-card/60 p-4">
			<div className="rounded-xl bg-background/50 p-4">
				<div className="flex items-start gap-2">
					<span className="icon-[solar--ticket-sale-linear] mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
					<div className="min-w-0 flex-1">
						<p className="m-0 text-[13px] font-semibold text-foreground">{t("redeemTitle")}</p>
						<p className="mt-1 mb-0 text-[12px] leading-relaxed text-muted-foreground">{t("redeemHint")}</p>
					</div>
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2">
					<input
						type="text"
						data-redeem-code-input
						value={code}
						onChange={(event) => setCode(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") void submit();
						}}
						placeholder={t("redeemPlaceholder")}
						autoComplete="off"
						spellCheck={false}
						className="h-9 min-w-[200px] flex-1 rounded-lg border-none bg-muted px-3 font-mono text-[13px] text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/60"
					/>
					<Button type="button" size="sm" className="h-9 rounded-lg px-3.5" disabled={busy} onClick={() => void submit()}>
						{busy ? t("redeemWorking") : t("redeemAction")}
					</Button>
				</div>
				{error !== "" ? (
					<p role="alert" className="mt-2 text-[12px] text-destructive">
						{error}
					</p>
				) : message !== "" ? (
					<p data-redeem-result role="status" className="mt-2 text-[12px] text-ok">
						{message}
					</p>
				) : null}
			</div>
		</section>
	);
}
