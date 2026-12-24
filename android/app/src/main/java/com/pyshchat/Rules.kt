package com.pyshchat

import java.io.File
import java.security.MessageDigest

const val BLOCK = 512 * 1024
const val LIMIT = 2147483648L
fun digest(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
fun hash(bytes: ByteArray) = digest(MessageDigest.getInstance("SHA-256").digest(bytes))
fun File.version(): String {
    val md = MessageDigest.getInstance("SHA-256")
    inputStream().use { stream ->
        val buf = ByteArray(65536)
        while (true) {
            val n = stream.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
    }
    return digest(md.digest())
}
fun verifyPin(pin: String?, actual: String) = require(pin == null || pin == actual) { "Ключ сервера изменился" }
fun offset(expected: String, actual: String, saved: Long, size: Long): Long {
    require(expected == actual && size in 1..LIMIT && saved in 0..size)
    return saved
}
// Retention uses only local write times, not the sender's clock or file name.
fun eligibleForCleanup(files:List<File>, cutoff:Long?):Boolean =
    cutoff==null || files.none { it.isFile && (it.lastModified()==0L || it.lastModified()>=cutoff) }

fun messageKey(peer: String, id: String) = "$peer:$id"
fun receiveBlock(input: java.io.DataInputStream, tmp: File, destination: File, pos: Long, size: Long, expected: String) {
        val bytes = ByteArray(minOf(BLOCK.toLong(),size-pos).toInt())
        input.readFully(bytes)

        java.io.RandomAccessFile(tmp,"rw").use {
            require(it.length()==pos)
            it.seek(pos)
            it.write(bytes)
            it.fd.sync()
        }
        if(tmp.length()==size) {
            if(tmp.version()!=expected) { tmp.delete(); error("Файл повреждён") }
            check(tmp.renameTo(destination))
        }
    }
