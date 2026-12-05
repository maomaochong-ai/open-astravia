import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";

const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/;

export function appMonitorRootPath(): string {
	return join(getAstraviaHomePath(), "app-monitor");
}

export function appMonitorSummaryPath(): string {
	return join(appMonitorRootPath(), "summary.json");
}

export function appMonitorProfilePath(): string {
	return join(appMonitorRootPath(), "profile.json");
}

export function appMonitorMonthsDirPath(): string {
	return join(appMonitorRootPath(), "months");
}

export function appMonitorMonthPath(month: string): string {
	if (!MONTH_KEY_PATTERN.test(month)) throw new Error(`Invalid app monitor month: ${month}`);
	return join(appMonitorMonthsDirPath(), `${month}.json`);
}
