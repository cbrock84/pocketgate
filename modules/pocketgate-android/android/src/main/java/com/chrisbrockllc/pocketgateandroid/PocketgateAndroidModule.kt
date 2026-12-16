package com.chrisbrockllc.pocketgateandroid

import android.content.Intent
import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Android home surfaces (At home on Android): hide from recent apps (D133),
 * the share target's hand-off (D134) and the Needs-you widget's snapshot
 * (D138). The Quick Settings tile (D135) needs nothing from JavaScript.
 */
class PocketgateAndroidModule : Module() {
  @Volatile private var hide = false
  @Volatile private var pending: ShareIngest.Pending? = null

  private val context get() = appContext.reactContext?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("PocketgateAndroid")
    Events("onShare")

    OnCreate { take(appContext.currentActivity?.intent) }
    OnNewIntent { intent -> if (take(intent)) sendEvent("onShare", emptyMap<String, Any>()) }
    OnActivityEntersForeground {
      take(appContext.currentActivity?.intent)
      applyHide()
    }

    // D133. Android 13 and later leave screenshots alone and only keep the app's picture out of recent apps;
    // older versions have only FLAG_SECURE, which also blocks screenshots and screen sharing.
    Function("setHideContent") { on: Boolean ->
      hide = on
      applyHide()
    }

    Function("hasShare") { pending != null }

    AsyncFunction("takeShare") {
      val p = pending
      pending = null
      val ctx = context
      if (p == null || ctx == null) null else ShareIngest.copy(ctx, p)
    }

    Function("setNeedsYouSnapshot") { count: Int, asOf: Double ->
      val ctx = context ?: return@Function null
      Snapshot.write(ctx, count.coerceAtLeast(0), asOf.toLong())
      NeedsYouWidget.updateAll(ctx)
      null
    }

    Function("clearNeedsYouSnapshot") {
      val ctx = context ?: return@Function null
      Snapshot.clear(ctx)
      NeedsYouWidget.updateAll(ctx)
      null
    }
  }

  private fun take(intent: Intent?): Boolean {
    // Any app can send a share; one with extras that will not unparcel is dropped rather than crash the app.
    val p = try { ShareIngest.from(intent) } catch (e: Exception) { null } ?: return false
    pending = p
    return true
  }

  private fun applyHide() {
    val activity = appContext.currentActivity ?: return
    val on = hide
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        activity.setRecentsScreenshotEnabled(!on)
      } else if (on) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }
  }
}
