package com.pyshchat

import java.io.*
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Random

fun main(args: Array<String>) {
    check(runCatching { verifyPin("original","replacement") }.isFailure)
    verifyPin("original","original")
    check(runCatching { offset("new","old",10,20) }.isFailure)
    check(runCatching { offset("v","v",21,20) }.isFailure)
    val dir=Files.createTempDirectory("pysh").toFile()
    val tmp=File(dir,"video.part")
    val dest=File(dir,"video")
    val count=if("--large" in args) 1000 else 4
    val size=BLOCK.toLong()*count
    val buf=ByteArray(BLOCK)
    val md=MessageDigest.getInstance("SHA-256")
    val random=Random(73)
    repeat(count) { random.nextBytes(buf); md.update(buf) }
    val version=digest(md.digest())
    random.setSeed(73)
    try {
        repeat(count) { index ->
            random.nextBytes(buf)
            if(index==count/2) {
                val truncated=DataInputStream(ByteArrayInputStream(buf,0,100))
                check(runCatching { receiveBlock(truncated,tmp,dest,tmp.length(),size,version) }.exceptionOrNull() is EOFException)
                check(tmp.length()==size/2)
                println("Resume: "+tmp.length())
            }
            val pos=offset(version,version,tmp.length(),size)
            receiveBlock(DataInputStream(buf.inputStream()),tmp,dest,pos,size,version)
        }
        check(!tmp.exists() && dest.length()==size && dest.version()==version)
        println("Pin, version, offset and stream OK: $size bytes SHA-256 $version")
    } finally { tmp.delete(); dest.delete(); dir.delete() }
}
