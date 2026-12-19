package com.pyshchat

import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.DataInputStream
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import java.util.concurrent.*
import kotlin.concurrent.thread

// The switch pairs two TCP streams. TLS handshakes and payloads stay between
// the two devices; tickets are single-use and issued over the group TLS link.
class Relay : Closeable {
    private class Pairing(val from:String,val to:String) {
        val first=UUID.randomUUID().toString()
        val second=UUID.randomUUID().toString()
        val created=System.nanoTime()
        var offered=false
        val sockets=mutableMapOf<String,Socket>()
    }
    private val listener=ServerSocket(0)
    private val pairs=mutableSetOf<Pairing>()
    private val pool=ThreadPoolExecutor(0,32,20,TimeUnit.SECONDS,SynchronousQueue())
    private val timer=Executors.newSingleThreadScheduledExecutor()
    init {
        timer.scheduleWithFixedDelay({ expire() },2,2,TimeUnit.SECONDS)
        pool.execute {
            while(!listener.isClosed) {
                val socket=try { listener.accept() } catch(_:Exception){ break }
                try { pool.execute { runCatching { attach(socket) }.onFailure { socket.close() } } }
                catch(_:RejectedExecutionException){ socket.close() }
            }
        }
    }
    private fun ticket(token:String,peer:String)=JSONObject().put("token",token)
        .put("peer",peer).put("port",listener.localPort)
    @Synchronized fun offer(from:String,to:String):JSONObject {
        require(!listener.isClosed && from!=to && pairs.size<24 && pairs.count { it.from==from }<6)
        val pair=Pairing(from,to)
        pairs.add(pair)
        return ticket(pair.first,to)
    }
    @Synchronized fun take(peer:String):JSONArray {
        val result=JSONArray()
        pairs.filter { it.to==peer && !it.offered }.forEach {
            it.offered=true
            result.put(ticket(it.second,it.from))
        }
        return result
    }
    private fun attach(socket:Socket) {
        socket.soTimeout=4000
        val bytes=ByteArray(36)
        DataInputStream(socket.getInputStream()).readFully(bytes)
        val token=String(bytes,Charsets.US_ASCII)
        synchronized(this) {
            val pair=pairs.first { it.first==token || it.second==token }
            require(token !in pair.sockets)
            pair.sockets[token]=socket
            if(pair.sockets.size!=2)return
            val a=pair.sockets.getValue(pair.first)
            val b=pair.sockets.getValue(pair.second)
            a.soTimeout=30000
            b.soTimeout=30000
            fun pipe(input:Socket,output:Socket) = thread(isDaemon=true,name="PyshRelay") {
                try { input.getInputStream().copyTo(output.getOutputStream(),65536) }
                catch(_:java.io.IOException) { /* peer closed */ }
                finally { drop(pair) }
            }
            pipe(a,b)
            pipe(b,a)
        }
    }
    @Synchronized private fun drop(pair:Pairing) {
        pairs.remove(pair)
        pair.sockets.values.forEach { runCatching { it.close() } }
    }
    @Synchronized private fun expire() {
        pairs.filter { it.sockets.size<2 && System.nanoTime()-it.created>12000000000L }.forEach(::drop)
    }
    @Synchronized fun revoke(peer:String) {
        pairs.filter { peer==it.from || peer==it.to }.forEach(::drop)
    }
    @Synchronized override fun close() {
        listener.close()
        pairs.toList().forEach(::drop)
        timer.shutdownNow()
        pool.shutdownNow()
    }
}
