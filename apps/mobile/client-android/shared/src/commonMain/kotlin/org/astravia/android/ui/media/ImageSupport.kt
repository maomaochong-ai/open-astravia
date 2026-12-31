package org.astravia.android.ui.media

import androidx.compose.ui.graphics.ImageBitmap

/**
 * An image decoded from [bytes]. A positive [maxDimension] lets the platform downsample
 * so the larger side stays near that many pixels (thumbnails); 0 keeps the full size.
 */
expect fun imageBitmapFromBytes(bytes: ByteArray, maxDimension: Int = 0): ImageBitmap?

/** An image from ARGB pixels, not premultiplied, row by row. */
expect fun imageBitmapFromPixels(pixels: IntArray, width: Int, height: Int): ImageBitmap
