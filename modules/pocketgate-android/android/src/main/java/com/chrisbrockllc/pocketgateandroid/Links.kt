package com.chrisbrockllc.pocketgateandroid

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri

/** The app's own links, opened by the tile and the widget like a launcher shortcut is (D96): they only navigate. */
internal object Links {
  const val NEEDS_YOU = "pocketgate://quick?a=needs-you"

  fun open(context: Context, url: String): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }

  fun pending(context: Context, url: String, requestCode: Int): PendingIntent =
    PendingIntent.getActivity(context, requestCode, open(context, url), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
}
