package com.chrisbrockllc.pocketgateandroid

import android.annotation.SuppressLint
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * A Quick Settings tile that opens Needs you (D135). It never shows a count or
 * a state: the shade can be pulled down on a locked phone, and the tile would
 * tell anyone holding it that something waits. A locked phone is unlocked
 * first; the app then lands on Needs you through the same quick link as the
 * launcher shortcut, with the same checks (D96).
 */
class NeedsYouTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) subtitle = null
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    if (isLocked) unlockAndRun { launch() } else launch()
  }

  @SuppressLint("StartActivityAndCollapseDeprecated")
  private fun launch() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startActivityAndCollapse(Links.pending(this, Links.NEEDS_YOU, 1))
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(Links.open(this, Links.NEEDS_YOU))
    }
  }
}
