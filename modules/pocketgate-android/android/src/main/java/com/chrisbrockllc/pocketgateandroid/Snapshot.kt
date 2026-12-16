package com.chrisbrockllc.pocketgateandroid

import android.content.Context

/** The widget's figure: a count and the time it was true. Written by the app, read by the widget (D138). */
internal data class Snapshot(val count: Int, val asOf: Long) {
  companion object {
    private const val PREFS = "pocketgate.widget"

    fun read(context: Context): Snapshot? {
      val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      if (!p.contains("count") || !p.contains("asOf")) return null
      val count = p.getInt("count", -1)
      val asOf = p.getLong("asOf", 0L)
      return if (count < 0 || asOf <= 0L) null else Snapshot(count, asOf)
    }

    fun write(context: Context, count: Int, asOf: Long) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt("count", count).putLong("asOf", asOf).apply()
    }

    fun clear(context: Context) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }
  }
}
