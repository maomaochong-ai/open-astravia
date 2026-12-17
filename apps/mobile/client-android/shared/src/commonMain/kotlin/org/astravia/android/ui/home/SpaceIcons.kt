package org.astravia.android.ui.home

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.AcUnit
import androidx.compose.material.icons.outlined.Apartment
import androidx.compose.material.icons.outlined.Assignment
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Bed
import androidx.compose.material.icons.outlined.Biotech
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.Celebration
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Eco
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.Lightbulb
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.LocalCafe
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.MilitaryTech
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Pets
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.RocketLaunch
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.SatelliteAlt
import androidx.compose.material.icons.outlined.Science
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.SportsBasketball
import androidx.compose.material.icons.outlined.SportsEsports
import androidx.compose.material.icons.outlined.SportsSoccer
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.TrackChanges
import androidx.compose.material.icons.outlined.TravelExplore
import androidx.compose.material.icons.outlined.TrendingUp
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.Work
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import org.astravia.android.domain.remote.RemoteSpaceIcon

/**
 * The desktop's workspace icons (`SPACE_ICONS`, solar names) as Material icons: the one
 * table every view reads, so no view branches per icon. A name the table lacks shows a folder.
 */
object SpaceIcons {
    val folder: ImageVector = Icons.Outlined.Folder

    /** The main workspace's icon, the desktop's `home`. */
    val main: ImageVector = Icons.Outlined.Home

    val byName: Map<String, ImageVector> =
        mapOf(
            "folder" to folder,
            "code" to Icons.Outlined.Code,
            "star" to Icons.Outlined.StarOutline,
            "book" to Icons.Outlined.MenuBook,
            "rocket" to Icons.Outlined.RocketLaunch,
            "case" to Icons.Outlined.Work,
            "cup" to Icons.Outlined.LocalCafe,
            "gamepad" to Icons.Outlined.SportsEsports,
            "music" to Icons.Outlined.MusicNote,
            "pen" to Icons.Outlined.Edit,
            "palette" to Icons.Outlined.Palette,
            "camera" to Icons.Outlined.CameraAlt,
            "video" to Icons.Outlined.Videocam,
            "globe" to Icons.Outlined.Public,
            "idea" to Icons.Outlined.Lightbulb,
            "heart" to Icons.Outlined.FavoriteBorder,
            "cart" to Icons.Outlined.ShoppingCart,
            "chart" to Icons.Outlined.BarChart,
            "growth" to Icons.Outlined.TrendingUp,
            "notebook" to Icons.Outlined.Book,
            "document" to Icons.Outlined.Description,
            "layers" to Icons.Outlined.Layers,
            "chip" to Icons.Outlined.Memory,
            "planet" to Icons.Outlined.Language,
            "cloud" to Icons.Outlined.Cloud,
            "bolt" to Icons.Outlined.Bolt,
            "leaf" to Icons.Outlined.Eco,
            "shop" to Icons.Outlined.Storefront,
            "gallery" to Icons.Outlined.PhotoLibrary,
            "bookmark" to Icons.Outlined.BookmarkBorder,
            "clipboard" to Icons.Outlined.Assignment,
            "checklist" to Icons.Outlined.Checklist,
            "target" to Icons.Outlined.TrackChanges,
            "medal" to Icons.Outlined.MilitaryTech,
            "testTube" to Icons.Outlined.Science,
            "server" to Icons.Outlined.Dns,
            "moon" to Icons.Outlined.DarkMode,
            "sun" to Icons.Outlined.LightMode,
            "confetti" to Icons.Outlined.Celebration,
            "key" to Icons.Outlined.Key,
            "lock" to Icons.Outlined.Lock,
            "mapPin" to Icons.Outlined.Place,
            "routing" to Icons.Outlined.Route,
            "shield" to Icons.Outlined.Shield,
            "chat" to Icons.Outlined.ChatBubbleOutline,
            "wallet" to Icons.Outlined.AccountBalanceWallet,
            "basketball" to Icons.Outlined.SportsBasketball,
            "football" to Icons.Outlined.SportsSoccer,
            "buildings" to Icons.Outlined.Apartment,
            "bed" to Icons.Outlined.Bed,
            "paw" to Icons.Outlined.Pets,
            "snowflake" to Icons.Outlined.AcUnit,
            "crown" to Icons.Outlined.EmojiEvents,
            "atom" to Icons.Outlined.Biotech,
            "user" to Icons.Outlined.Person,
            "team" to Icons.Outlined.Groups,
            "compass" to Icons.Outlined.Explore,
            "flag" to Icons.Outlined.Flag,
            "telescope" to Icons.Outlined.TravelExplore,
            "satellite" to Icons.Outlined.SatelliteAlt,
            "home" to main,
        )

    /** The Material icon for a solar name; null for an emoji, which shows as text. */
    fun vector(icon: RemoteSpaceIcon): ImageVector? =
        when (icon.kind) {
            "emoji" -> null
            else -> byName[icon.value] ?: folder
        }
}

/** A workspace's icon: the Material icon from [SpaceIcons], or the emoji as text at the same size. */
@Composable
fun SpaceIconView(icon: RemoteSpaceIcon?, size: Dp, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) {
    // No icon is the main workspace's.
    val vector = if (icon == null) SpaceIcons.main else SpaceIcons.vector(icon)
    if (vector != null) {
        Icon(vector, contentDescription = null, tint = tint, modifier = modifier.size(size))
    } else {
        Box(modifier.size(size), contentAlignment = Alignment.Center) {
            Text(icon?.value.orEmpty(), fontSize = emojiSize(size.value), maxLines = 1)
        }
    }
}

private fun emojiSize(dp: Float): TextUnit = (dp * 0.85f).sp
