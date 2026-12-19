package com.pyshchat

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

// Never resolve an incoming display name as a filesystem path.
fun exportName(label: String): String {
    val clean = label.filterNot { it.isISOControl() || it in "/\\:*?\"<>|" || it in '\u202a'..'\u202e' }
        .trim().trim('.')
    return clean.takeLast(100).ifBlank { "PyshChat" }
}

fun saveDownload(context: Context, source: File, label: String, mime: String) {
    val name = exportName(label)
    if (Build.VERSION.SDK_INT >= 29) {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values))
        try {
            checkNotNull(resolver.openOutputStream(uri)).use { output ->
                source.inputStream().use { it.copyTo(output, 65536) }
            }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            check(resolver.update(uri, values, null, null) == 1)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
    } else {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        dir.mkdirs()
        val ext = name.substringAfterLast('.', "").filter { it.isLetterOrDigit() }.take(10)
        val target = File.createTempFile("PyshChat-", ".$ext", dir)
        try {
            target.outputStream().use { output -> source.inputStream().use { it.copyTo(output,65536) } }
        } catch (e: Exception) {
            target.delete()
            throw e
        }
        MediaScannerConnection.scanFile(context, arrayOf(target.path), arrayOf(mime), null)
    }
}
