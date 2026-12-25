import igAnimeMystery from "../assets/stills/ig-game-anime-mystery.webp";
import igCyberBoss from "../assets/stills/ig-game-cyber-boss.webp";
import igFantasyFork from "../assets/stills/ig-game-fantasy-fork.webp";
import igPixelDungeon from "../assets/stills/ig-game-pixel-dungeon.webp";
import igMidnightStation from "../assets/stills/ig-midnight-station.webp";
import igNeonRain from "../assets/stills/ig-neon-rain.webp";
import igPalaceReborn from "../assets/stills/ig-palace-reborn.webp";
import igRooftopSunset from "../assets/stills/ig-rooftop-sunset.webp";

const STILL_BY_NAME: Record<string, string> = {
	"midnight-station": igMidnightStation,
	"game-cyber-boss": igCyberBoss,
	"palace-reborn": igPalaceReborn,
	"game-fantasy-fork": igFantasyFork,
	"neon-rain": igNeonRain,
	"game-anime-mystery": igAnimeMystery,
	"rooftop-sunset": igRooftopSunset,
	"game-pixel-dungeon": igPixelDungeon,
};

export function stillUrl(name: string): string {
	return STILL_BY_NAME[name] ?? "";
}
