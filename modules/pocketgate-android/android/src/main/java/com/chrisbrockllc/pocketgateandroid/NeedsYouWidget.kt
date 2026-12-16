package com.chrisbrockllc.pocketgateandroid

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.widget.RemoteViews
import java.util.Date

/**
 * The Needs-you widget (D138): how many approvals and questions wait, and when
 * that was true. No chat names, no buttons: it sits on the Home Screen where
 * anyone can read it. It is drawn only from the snapshot the app last wrote
 * (`Snapshot`), so it never wakes the app or touches the network; between
 * runs it says how old its figure is rather than pretend to be live.
 */
class NeedsYouWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) manager.updateAppWidget(id, views(context))
  }

  companion object {
    fun updateAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, NeedsYouWidget::class.java))
      if (ids.isEmpty()) return
      val v = views(context)
      for (id in ids) manager.updateAppWidget(id, v)
    }

    private fun views(context: Context): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.pocketgate_widget)
      val snap = Snapshot.read(context)
      if (snap == null) {
        v.setTextViewText(R.id.pocketgate_widget_count, "")
        v.setTextViewText(R.id.pocketgate_widget_label, "Needs you")
        v.setTextViewText(R.id.pocketgate_widget_asof, "Open Pocketgate to update")
      } else {
        v.setTextViewText(R.id.pocketgate_widget_count, if (snap.count == 0) "0" else snap.count.toString())
        v.setTextViewText(R.id.pocketgate_widget_label, if (snap.count == 0) "Nothing waits" else if (snap.count == 1) "waits for you" else "wait for you")
        v.setTextViewText(R.id.pocketgate_widget_asof, "As of ${asOf(context, snap.asOf)}")
      }
      v.setOnClickPendingIntent(R.id.pocketgate_widget_root, Links.pending(context, Links.NEEDS_YOU, 2))
      return v
    }

    private fun asOf(context: Context, at: Long): String {
      val date = Date(at)
      return if (DateUtils.isToday(at)) DateFormat.getTimeFormat(context).format(date) else DateFormat.getMediumDateFormat(context).format(date)
    }
  }
}
