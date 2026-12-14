package com.chrisbrockllc.pocketgatekeys

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/** Installs the websocket redirect guard (SocketRedirects, D103) when the app starts, before any JavaScript runs. */
class PocketgateKeysPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          SocketRedirects.refuse()
        }
      },
    )
}
