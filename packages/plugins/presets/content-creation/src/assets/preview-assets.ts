import assets_covers_ab_compare_jpg from "./covers/ab-compare.jpg";
import assets_covers_cyber_changan_jpg from "./covers/cyber-changan.jpg";
import assets_covers_digital_lipsync_jpg from "./covers/digital-lipsync.jpg";
import assets_covers_mecha_wasteland_jpg from "./covers/mecha-wasteland.jpg";
import assets_covers_midnight_call_jpg from "./covers/midnight-call.jpg";
import assets_covers_neon_rain_jpg from "./covers/neon-rain.jpg";
import assets_covers_twist_revenge_jpg from "./covers/twist-revenge.jpg";
import assets_covers_xianxia_sword_jpg from "./covers/xianxia-sword.jpg";
import assets_covers_last_ferry_webp from "./covers/last-ferry.webp";
import assets_stills_last_ferry_turn_webp from "./stills/last-ferry-turn.webp";
import assets_covers_pet_ip_svg from "./covers/pet-ip.svg";
import assets_stills_ab_compare_webp from "./stills/ab-compare.webp";
import assets_stills_cyber_changan_webp from "./stills/cyber-changan.webp";
import assets_stills_digital_lipsync_webp from "./stills/digital-lipsync.webp";
import assets_stills_ig_game_anime_mystery_webp from "./stills/ig-game-anime-mystery.webp";
import assets_stills_ig_game_cyber_boss_webp from "./stills/ig-game-cyber-boss.webp";
import assets_stills_ig_game_fantasy_fork_webp from "./stills/ig-game-fantasy-fork.webp";
import assets_stills_ig_game_pixel_dungeon_webp from "./stills/ig-game-pixel-dungeon.webp";
import assets_stills_ig_midnight_station_webp from "./stills/ig-midnight-station.webp";
import assets_stills_ig_neon_rain_webp from "./stills/ig-neon-rain.webp";
import assets_stills_ig_palace_reborn_webp from "./stills/ig-palace-reborn.webp";
import assets_stills_ig_rooftop_sunset_webp from "./stills/ig-rooftop-sunset.webp";
import assets_stills_mecha_wasteland_webp from "./stills/mecha-wasteland.webp";
import assets_stills_midnight_call_webp from "./stills/midnight-call.webp";
import assets_stills_neon_rain_webp from "./stills/neon-rain.webp";
import assets_stills_project_film_webp from "./stills/project-film.webp";
import assets_stills_project_storyboard_webp from "./stills/project-storyboard.webp";
import assets_stills_project_studio_webp from "./stills/project-studio.webp";
import assets_stills_twist_revenge_webp from "./stills/twist-revenge.webp";
import assets_stills_xianxia_sword_webp from "./stills/xianxia-sword.webp";
/**
 * (commit 3f9b254a670553b89fbab492ce5c251fd03c7546, Apache-2.0).
 */

export const UPSTREAM_COVERS = {
	"ab-compare": assets_covers_ab_compare_jpg,
	"cyber-changan": assets_covers_cyber_changan_jpg,
	"digital-lipsync": assets_covers_digital_lipsync_jpg,
	"mecha-wasteland": assets_covers_mecha_wasteland_jpg,
	"midnight-call": assets_covers_midnight_call_jpg,
	"neon-rain": assets_covers_neon_rain_jpg,
	"twist-revenge": assets_covers_twist_revenge_jpg,
	"xianxia-sword": assets_covers_xianxia_sword_jpg,
	"last-ferry": assets_covers_last_ferry_webp,
	"pet-ip": assets_covers_pet_ip_svg,
} as const;

export const UPSTREAM_STILLS = {
	"ab-compare": assets_stills_ab_compare_webp,
	"cyber-changan": assets_stills_cyber_changan_webp,
	"digital-lipsync": assets_stills_digital_lipsync_webp,
	"ig-game-anime-mystery": assets_stills_ig_game_anime_mystery_webp,
	"ig-game-cyber-boss": assets_stills_ig_game_cyber_boss_webp,
	"ig-game-fantasy-fork": assets_stills_ig_game_fantasy_fork_webp,
	"ig-game-pixel-dungeon": assets_stills_ig_game_pixel_dungeon_webp,
	"ig-midnight-station": assets_stills_ig_midnight_station_webp,
	"ig-neon-rain": assets_stills_ig_neon_rain_webp,
	"ig-palace-reborn": assets_stills_ig_palace_reborn_webp,
	"ig-rooftop-sunset": assets_stills_ig_rooftop_sunset_webp,
	"mecha-wasteland": assets_stills_mecha_wasteland_webp,
	"midnight-call": assets_stills_midnight_call_webp,
	"neon-rain": assets_stills_neon_rain_webp,
	"project-film": assets_stills_project_film_webp,
	"project-storyboard": assets_stills_project_storyboard_webp,
	"project-studio": assets_stills_project_studio_webp,
	"twist-revenge": assets_stills_twist_revenge_webp,
	"xianxia-sword": assets_stills_xianxia_sword_webp,
	"last-ferry-turn": assets_stills_last_ferry_turn_webp,
} as const;

export type UpstreamCoverId = keyof typeof UPSTREAM_COVERS;
export type UpstreamStillId = keyof typeof UPSTREAM_STILLS;

export function getUpstreamCover(id: UpstreamCoverId): string {
	return UPSTREAM_COVERS[id];
}

export function getUpstreamStill(id: UpstreamStillId): string {
	return UPSTREAM_STILLS[id];
}
