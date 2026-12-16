package com.chrisbrockllc.pocketgateandroid

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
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
    val action = intent.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(MAX_TEXT)
    val subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()?.take(500)
    val uris = LinkedHashSet<Uri>()
    if (action == Intent.ACTION_SEND) streamExtra(intent)?.let { uris.add(it) } else uris.addAll(streamList(intent))
    intent.clipData?.let { clip -> for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) } }
    intent.action = TAKEN
    intent.removeExtra(Intent.EXTRA_TEXT)
    intent.removeExtra(Intent.EXTRA_STREAM)
    if (text.isNullOrEmpty() && uris.isEmpty()) return null
    return Pending(text, subject, uris.toList(), intent.type)
  }

  @Suppress("DEPRECATION")
  private fun streamExtra(intent: Intent): Uri? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
    else intent.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri

  @Suppress("DEPRECATION")
  private fun streamList(intent: Intent): List<Uri> =
    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
    else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)) ?: emptyList()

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

  private fun ownAuthority(context: Context, uri: Uri): Boolean {
    val authority = uri.authority ?: return true
    val owner = try { context.packageManager.resolveContentProvider(authority, 0)?.packageName } catch (e: Exception) { null }
    return owner == null || owner == context.packageName
  }

  private fun displayName(context: Context, uri: Uri): String? =
    try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    } catch (e: Exception) { null }
}
