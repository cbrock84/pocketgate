package com.chrisbrockllc.pocketgatekeys

import android.app.Activity
import android.view.KeyEvent
import android.view.Window
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Hardware keyboard shortcuts on Android tablets, foldables and Chromebooks.
 *
 * Wraps the activity window's callback so key presses are seen before the
 * focused view takes them, without editing MainActivity. Command maps to
 * either Ctrl or Meta, since Android keyboards rarely have a Command key.
 */
class PocketgateKeysModule : Module() {
  private data class Combo(val keyCode: Int, val shift: Boolean, val alt: Boolean, val primary: Boolean)

  @Volatile private var commands: Map<Combo, String> = emptyMap()

  override fun definition() = ModuleDefinition {
    Name("PocketgateKeys")
    Events("onKeyCommand")

    OnCreate {
      SocketRedirects.refuse()
      install(appContext.currentActivity)
    }
    OnActivityEntersForeground { install(appContext.currentActivity) }

    // D103: called just before a websocket with proxy headers opens. JavaScript sends the headers only on true.
    Function("refuseSocketRedirects") { SocketRedirects.refuse() }

    Function("setCommands") { list: List<Map<String, Any?>> ->
      val next = mutableMapOf<Combo, String>()
      for (item in list) {
        val id = item["id"] as? String ?: continue
        val input = item["input"] as? String ?: continue
        val code = keyCodeOf(input) ?: continue
        @Suppress("UNCHECKED_CAST")
        val mods = (item["modifiers"] as? List<String>) ?: emptyList()
        next[Combo(code, "shift" in mods, "alt" in mods, "cmd" in mods || "ctrl" in mods)] = id
      }
      commands = next
    }
  }

  private fun keyCodeOf(input: String): Int? = when (input) {
    "enter" -> KeyEvent.KEYCODE_ENTER
    "escape" -> KeyEvent.KEYCODE_ESCAPE
    "up" -> KeyEvent.KEYCODE_DPAD_UP
    "down" -> KeyEvent.KEYCODE_DPAD_DOWN
    "," -> KeyEvent.KEYCODE_COMMA
    "/" -> KeyEvent.KEYCODE_SLASH
    else -> if (input.length == 1 && input[0] in 'a'..'z') KeyEvent.KEYCODE_A + (input[0] - 'a') else null
  }

  private fun handle(event: KeyEvent): Boolean {
    if (event.action != KeyEvent.ACTION_DOWN || event.repeatCount > 0) return false
    val combo = Combo(event.keyCode, event.isShiftPressed, event.isAltPressed, event.isCtrlPressed || event.isMetaPressed)
    val id = commands[combo] ?: return false
    sendEvent("onKeyCommand", mapOf("id" to id))
    return true
  }

  private fun install(activity: Activity?) {
    val window = activity?.window ?: return
    val current = window.callback ?: return
    if (current is KeyCallback) return
    window.callback = KeyCallback(current) { handle(it) }
  }

  private class KeyCallback(
    private val wrapped: Window.Callback,
    private val onKey: (KeyEvent) -> Boolean,
  ) : Window.Callback by wrapped {
    override fun dispatchKeyEvent(event: KeyEvent): Boolean = onKey(event) || wrapped.dispatchKeyEvent(event)
  }
}
