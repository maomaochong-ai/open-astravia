import { ipcMain } from "electron";
import { listActiveSponsors } from "../sponsors/sponsor-host.js";

export function registerSponsorsIpc(): () => void {
	ipcMain.handle("astravia:sponsors:list", () => listActiveSponsors());
	return () => ipcMain.removeHandler("astravia:sponsors:list");
}
