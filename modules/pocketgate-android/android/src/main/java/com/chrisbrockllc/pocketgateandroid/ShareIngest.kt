package com.chrisbrockllc.pocketgateandroid

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID

/**
 * What another app shared into Pocketgate (D134). Read once, then the intent is
 * marked taken, so turning the phone or coming back to the app never shares it
 * again. Files are copied into the app's cache, up to the composer's limits
 * (D21): four files, 10 MB each; the size is enforced while copying, whatever
 * the sending app claims. Only content:// addresses from other apps are read:
 * a file:// path, or an address served by Pocketgate itself, could point at the
 * app's own private files and carry them out to the agent.
 */
internal object ShareIngest {
  const val MAX_FILES = 4
  const val MAX_BYTES = 10L * 1024 * 1024
  const val MAX_TEXT = 100_000
  private const val TAKEN = "com.chrisbrockllc.pocketgate.SHARE_TAKEN"

  data class Pending(val text: String?, val subject: String?, val uris: List<Uri>, val type: String?)

  fun from(intent: Intent?): Pending? {
    if (intent == null) return null
    // Reopened from recent apps after the process died: the system hands back the original share. It was used then.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    val action = intent.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(MAX_TEXT)
    val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()?.take(500)
    val uris = LinkedHashSet<Uri>()
    if (action == Intent.ACTION_SEND) streamExtra(intent)?.let { uris.add(it) } else uris.addAll(streamList(intent))
    intent.action = TAKEN
    intent.removeExtra(Intent.EXTRA_TEXT)
    intent.removeExtra(Intent.EXTRA_STREAM)
    if (text.isNullOrEmpty() && uris.isEmpty()) return null
    return Pending(text, subject, uris.toList(), intent.type)
  }

  // The untyped getters: the typed ones added in Android 13 throw on some Android 13 builds.
  @Suppress("DEPRECATION")
  private fun streamExtra(intent: Intent): Uri? = intent.getParcelableExtra<android.os.Parcelable>(Intent.EXTRA_STREAM) as? Uri

  @Suppress("DEPRECATION")
  private fun streamList(intent: Intent): List<Uri> =
    intent.getParcelableArrayListExtra<android.os.Parcelable>(Intent.EXTRA_STREAM)?.mapNotNull { it as? Uri } ?: emptyList()

  /** Copies the files and returns `{ text, subject, files: [{ path, name, mime, bytes }], refused: [{ name, reason }] }`. */
  fun copy(context: Context, p: Pending): Map<String, Any?> {
    val dir = File(context.cacheDir, "pg-share").apply { mkdirs() }
    val files = mutableListOf<Map<String, Any?>>()
    val refused = mutableListOf<Map<String, Any?>>()
    for ((i, uri) in p.uris.withIndex()) {
      val name = displayName(context, uri) ?: "file"
      if (i >= MAX_FILES) {
        refused.add(mapOf("name" to name, "reason" to "too-many"))
        continue
      }
      if (uri.scheme != ContentResolver.SCHEME_CONTENT || ownAuthority(context, uri)) {
        refused.add(mapOf("name" to name, "reason" to "not-readable"))
        continue
      }
      val out = File(dir, UUID.randomUUID().toString())
      try {
        val copied = context.contentResolver.openInputStream(uri)?.use { input ->
          out.outputStream().use { output ->
            val buf = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              total += n
              if (total > MAX_BYTES) return@use -1L
              output.write(buf, 0, n)
            }
            total
          }
        } ?: -2L
        when {
          copied == -1L -> { out.delete(); refused.add(mapOf("name" to name, "reason" to "too-big")) }
          copied <= 0L -> { out.delete(); refused.add(mapOf("name" to name, "reason" to if (copied == 0L) "empty" else "not-readable")) }
          else -> files.add(mapOf("path" to out.absolutePath, "name" to name, "mime" to (context.contentResolver.getType(uri) ?: ""), "bytes" to copied.toDouble()))
        }
      } catch (e: Exception) {
        out.delete()
        refused.add(mapOf("name" to name, "reason" to "not-readable"))
      }
    }
    return mapOf("text" to p.text, "subject" to p.subject, "files" to files, "refused" to refused)
  }

  /**
   * True for an address served by one of Pocketgate's own providers, with no
   * authority, or with a user prefix ("0@host"): Android strips that prefix
   * and could resolve it to an own provider, so it is refused outright.
   */
  private fun ownAuthority(context: Context, uri: Uri): Boolean {
    val authority = uri.authority ?: return true
    if (authority.contains('@')) return true
    val own = try {
      @Suppress("DEPRECATION")
      context.packageManager.getPackageInfo(context.packageName, android.content.pm.PackageManager.GET_PROVIDERS).providers
    } catch (e: Exception) { return true }
    return own?.any { p -> p.authority?.split(";")?.any { it.equals(authority, ignoreCase = true) } == true } == true
  }

  private fun displayName(context: Context, uri: Uri): String? =
    try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    } catch (e: Exception) { null }
}
