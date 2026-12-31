package com.pyshchat

import android.util.Base64
import org.json.JSONObject
import java.io.*
import java.net.BindException
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLServerSocket

// Browser access is separate from the mutual-TLS port. Identity and attempt
// are assigned to a single WSS connection; clients cannot choose either.
class BrowserPeer(val socket:Socket) {
    val token=UUID.randomUUID().toString()+UUID.randomUUID()
    val id=hash(token.toByteArray())
    val attempt=UUID.randomUUID().toString()
    val transferring=AtomicBoolean()
    var name=""
    var spki=""
    val cursors=ConcurrentHashMap<String,Long>()
    val signals=ArrayBlockingQueue<JSONObject>(32)
    var after=0L
    var read=0L
    @Volatile var admitted=false
    fun checkAccess()=check(admitted && !socket.isClosed)
    fun revoke(){admitted=false;socket.close()}
}

class BrowserHost(private val room:Room):Closeable {
    val identity=Identity(true)
    fun online(id:String)=peers.values.any { it.id==id && it.admitted && !it.socket.isClosed }
    fun call(from:String,to:String,payload:JSONObject){
        require(from!=to && payload.toString().length<=24000)
        peers.values.find { it.id==to && it.admitted }?.signals?.offer(JSONObject().put("from",from).put("data",JSONObject().put("call",payload)))
    }
    fun signal(from:BrowserPeer,to:String,signal:JSONObject){
        require(to!=from.id && signal.toString().length<=18000)
        peers.values.find { it.id==to && it.admitted }?.signals?.offer(JSONObject().put("from",from.id).put("data",signal))
    }
    private val pool=ThreadPoolExecutor(0,32,20,TimeUnit.SECONDS,SynchronousQueue())
    private val sockets=ConcurrentHashMap.newKeySet<Socket>()
    private val peers=ConcurrentHashMap<String,BrowserPeer>()
    private val slots=Semaphore(12)
    private val listener:SSLServerSocket
    val port get()=listener.localPort
    init {
        val factory=identity.tls.serverSocketFactory
        listener=(try{factory.createServerSocket(48574)}catch(_:BindException){factory.createServerSocket(0)}) as SSLServerSocket
        listener.enabledProtocols=listener.supportedProtocols.filter { it=="TLSv1.2" || it=="TLSv1.3" }.toTypedArray()
        pool.execute {
            while(!listener.isClosed){
                val socket=try{listener.accept()}catch(_:IOException){break}
                sockets.add(socket)
                try { pool.execute {
                    try { socket.use { if(!listener.isClosed) serve(it) } }
                    catch(_:Exception){ /* malformed or interrupted client */ }
                    finally { sockets.remove(socket) }
                } }catch(_:RejectedExecutionException){sockets.remove(socket);socket.close()}
            }
        }
    }
    fun revoke(id:String){peers.values.find { it.id==id }?.revoke()}
    override fun close(){
        listener.close()
        peers.values.forEach { runCatching { it.revoke() } }
        sockets.forEach { runCatching { it.close() } }
        pool.shutdown()
    }
    // One HTTP request per connection. No path mapping, chunked input or proxy headers.
    private fun serve(socket:Socket){
        require(socket.inetAddress.isSiteLocalAddress || socket.inetAddress.isLoopbackAddress)
        require(socket.localAddress.isSiteLocalAddress || socket.localAddress.isLoopbackAddress)
        socket.soTimeout=10000
        val input=DataInputStream(socket.getInputStream().buffered())
        val out=DataOutputStream(socket.getOutputStream().buffered())
        val header=StringBuilder()
        while(!header.endsWith("\r\n\r\n")){
            require(header.length<16384)
            header.append(input.readUnsignedByte().toChar())
        }
        val lines=header.toString().trimEnd().split("\r\n")
        val h=mutableMapOf<String,String>()
        for(line in lines.drop(1)){
            val key=line.substringBefore(':').lowercase()
            require(':' in line && h.put(key,line.substringAfter(':').trim())==null)
        }
        val host=requireNotNull(socket.localAddress.hostAddress)+":"+port
        require(h["host"]==host && "transfer-encoding" !in h)
        val route=lines.first().removeSuffix(" HTTP/1.1")
        fun respond(type:String,size:Long,status:String="200 OK"){
            out.writeBytes("HTTP/1.1 $status\r\nContent-Type: $type\r\nContent-Length: $size\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data:; connect-src 'self' wss://$host; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'\r\n\r\n")
        }
        val asset=when(route){
            "GET /" -> "index.html" to "text/html; charset=utf-8"
            "GET /app.js" -> "app.js" to "text/javascript"
            "GET /style.css" -> "style.css" to "text/css"
            else -> null
        }
        if(asset!=null){
            val bytes=room.ctx.assets.open("browser/"+asset.first).use { it.readBytes() }
            respond(asset.second,bytes.size.toLong());out.write(bytes)
        }else if(route=="GET /favicon.ico"){
            respond("image/x-icon",0,"204 No Content")
        }else if(h["origin"]!="https://$host"){
            respond("text/plain",0,"403 Forbidden")
        }else if(route=="GET /chat"){
            require(h["upgrade"]?.lowercase()=="websocket" && h["sec-websocket-version"]=="13")
            val key=requireNotNull(h["sec-websocket-key"])
            require(key.matches(Regex("[A-Za-z0-9+/]{22}==")) && slots.tryAcquire())
            val peer=BrowserPeer(socket)
            peers[peer.token]=peer
            try {
                val accept=MessageDigest.getInstance("SHA-1").digest((key+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray())
                out.writeBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "+Base64.encodeToString(accept,Base64.NO_WRAP)+"\r\n\r\n")
                out.flush()
                socket.soTimeout=90000
                exchange(peer,input,out)
            }finally{
                peers.remove(peer.token)
                peer.admitted=false
                slots.release()
                if(peer.name.isNotEmpty())room.browserClosed(peer)
            }
        }else{
            val peer=h["x-session"]?.let { peers[it] }
            if(peer==null || !peer.admitted || !peer.transferring.compareAndSet(false,true)){
                respond("text/plain",0,"403 Forbidden")
            }else try{
                when(route){
                    "POST /upload" -> {
                        val size=requireNotNull(h["content-length"]).toLong()
                        if(!room.permitsUpload(size,h["x-chat"].orEmpty())){respond("text/plain",0,"403 Forbidden");out.flush();return}
                        room.browserUpload(peer,h["x-chat"].orEmpty(),h["x-box"],h["x-id"],h["x-reply"].orEmpty(),URLDecoder.decode(h["x-forwarded"].orEmpty(),"UTF-8"),URLDecoder.decode(requireNotNull(h["x-name"]),"UTF-8"),size,input)
                        respond("text/plain",0)
                    }
                    "POST /download" -> {
                        val file=runCatching { room.browserFile(peer,h["x-chat"].orEmpty(),requireNotNull(h["x-key"])) }.getOrNull()
                        if(file==null){respond("text/plain",0,"403 Forbidden");out.flush();return}
                        file.inputStream().use { src ->
                            respond("application/octet-stream",file.length())
                            val buf=ByteArray(65536)
                            while(true){
                                val n=src.read(buf)
                                if(n<0)break
                                peer.checkAccess()
                                room.paceFile()
                                out.write(buf,0,n)
                            }
                        }
                    }
                    else -> respond("text/plain",0,"404 Not Found")
                }
            }finally{peer.transferring.set(false)}
        }
        out.flush()
    }

    // Only complete masked text and control frames. Files never enter this channel.
    private fun exchange(peer:BrowserPeer,input:DataInputStream,out:DataOutputStream){
        var last=0L
        while(!listener.isClosed){
            val frame=input.readUnsignedByte()
            require(frame in listOf(0x81,0x88,0x89,0x8a))
            val length=input.readUnsignedByte()
            require(length in 128..254 && (frame==0x81 || length<254))
            val size=if(length==254)input.readUnsignedShort() else length-128
            require(size<=32000)
            val mask=ByteArray(4).also(input::readFully)
            val body=ByteArray(size).also(input::readFully)
            for(i in body.indices)body[i]=(body[i].toInt() xor mask[i%4].toInt()).toByte()
            if(frame==0x8a)continue
            val reply=if(frame==0x81){
                val now=android.os.SystemClock.elapsedRealtime()
                if(now-last<75)Thread.sleep(75-(now-last))
                last=android.os.SystemClock.elapsedRealtime()
                room.browserSync(peer,JSONObject(String(body,Charsets.UTF_8))).toString().toByteArray()
            }else body
            require(reply.size<=65535)
            out.writeByte(if(frame==0x89)0x8a else frame)
            if(reply.size<126)out.writeByte(reply.size) else {out.writeByte(126);out.writeShort(reply.size)}
            out.write(reply);out.flush()
            if(frame==0x88)return
        }
    }
}
