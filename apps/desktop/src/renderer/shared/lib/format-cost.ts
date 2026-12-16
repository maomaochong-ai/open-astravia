const formatters = new Map<string, Intl.NumberFormat>();

function usdFormatter(locale: string, fractionDigits: 2 | 4): Intl.NumberFormat {
	const key = `${locale}:${fractionDigits}`;
	let formatter = formatters.get(key);
	if (!formatter) {
		formatter = new Intl.NumberFormat(locale, {
			style: "currency",
			currency: "USD",
			currencyDisplay: "narrowSymbol",
			minimumFractionDigits: fractionDigits,
			maximumFractionDigits: fractionDigits,
		});
		formatters.set(key, formatter);
	}
	return formatter;
}

/** 美元花费：不足 1 美元保留 4 位小数（单次调用常是几分之一美分），1 美元起保留 2 位。 */
export function formatUsdCost(value: number, locale: string): string {
	return usdFormatter(locale, Math.abs(value) < 1 ? 4 : 2).format(value);
}
