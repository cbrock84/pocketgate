package com.chrisbrockllc.pocketgatekeys

import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.websocket.WebSocketModule

/**
 * D103: React Native's Android WebSocketModule builds each socket's OkHttp client from the shared one, which
 * follows redirects, and OkHttp keeps custom headers on a redirect to another host (it drops only
 * Authorization). A gateway's proxy headers (a Cloudflare Access secret among them) would then reach whatever
 * host a 3xx on the upgrade names. This turns redirects off for websockets only, through the hook
 * WebSocketModule offers for its own clients; fetch, images and everything else keep the shared client as it
 * is. With redirects off, OkHttp hands the 3xx back and the upgrade fails ("Expected HTTP 101").
 */
internal object SocketRedirects {
  private val noRedirects = CustomClientBuilder { builder ->
    builder.followRedirects(false).followSslRedirects(false)
  }

  /** Installs the guard (again, if another library replaced it) and says it is in place. */
  fun refuse(): Boolean {
    WebSocketModule.setCustomClientBuilder(noRedirects)
    return true
  }
}
