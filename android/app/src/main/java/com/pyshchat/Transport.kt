package com.pyshchat

import java.io.*
import java.net.*
import java.util.concurrent.*
import javax.net.ssl.*
import org.json.JSONObject

enum class Op { JOIN, SYNC, PUT, GET, TUNNEL }
fun frame(op: Op) = JSONObject().put("op", op.name)
class Link(val socket: SSLSocket) : Closeable {
    val input = DataInputStream(BufferedInputStream(socket.inputStream))
    val output = DataOutputStream(BufferedOutputStream(socket.outputStream))
    fun peer(): String {
        socket.soTimeout = 15000
        socket.startHandshake()
        return hash(socket.session.peerCertificates.first().publicKey.encoded)
    }
    fun read(): JSONObject {
        val n = input.readInt()
        require(n in 1..65536)
        val bytes = ByteArray(n)
        input.readFully(bytes)
        return JSONObject(String(bytes, Charsets.UTF_8)).also { require(it.getInt("v")==1) }
    }
    @Synchronized fun send(m: JSONObject, bytes: ByteArray? = null) {
        val data = m.put("v",1).toString().toByteArray()
        require(data.size <= 65536)
        output.writeInt(data.size)
        output.write(data)
        if (bytes != null) output.write(bytes)
        output.flush()
    }
    override fun close() = socket.close()
}

class Transport(private val identity: Identity, context: android.content.Context) : Closeable {
    private val connectivity = context.getSystemService(android.net.ConnectivityManager::class.java)!!
    // Bind only new connections; Wi-Fi without WAN need not be the default network.
    @Suppress("DEPRECATION")
    private fun wifi() = connectivity.allNetworks.firstOrNull {
        connectivity.getNetworkCapabilities(it)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true
    }
    private val sockets = ConcurrentHashMap.newKeySet<SSLSocket>()
    private val pool = ThreadPoolExecutor(0,24,30,TimeUnit.SECONDS,SynchronousQueue())
    // The host has two independent accept loops: private chats and the room.
    // Interrupting a worker alone does not unblock ServerSocket.accept().
    private val listeners = mutableListOf<SSLServerSocket>()
    @Synchronized fun listen(preferred: Int=48573, handle: (Link)->Unit): Int {
        check(!pool.isShutdown)
        val factory = identity.tls.serverSocketFactory
        val server = (try { factory.createServerSocket(preferred) } catch (_: BindException) {
            factory.createServerSocket(0)
        }) as SSLServerSocket
        listeners.add(server)
        server.needClientAuth = true
        pool.execute {
            while (!server.isClosed) {
                val socket = try { server.accept() as SSLSocket } catch (_: IOException) { break }
                try { pool.execute { runCatching { use(socket, handle) } } }
                catch (_: RejectedExecutionException) { socket.close() }
            }
        }
        return server.localPort
    }
    private fun use(socket: SSLSocket, action: (Link)->Unit) {
        sockets.add(socket)
        try { socket.use { check(!pool.isShutdown); action(Link(socket)) } }
        finally { sockets.remove(socket) }
    }
    fun connect(host: String, port: Int, pin: String?, token:String?=null, accepting:Boolean=false, action: (Link)->Unit) {
        Socket().use { socket ->
            val network = if(host=="127.0.0.1") null else wifi()
            network?.bindSocket(socket)
            val address = network?.getByName(host) ?: InetAddress.getByName(host)
            socket.connect(InetSocketAddress(address,port),4000)
            if(token!=null) socket.getOutputStream().write(token.toByteArray(Charsets.US_ASCII))
            val tls = identity.client(pin).socketFactory.createSocket(socket,host,port,true) as SSLSocket
            if(accepting) {
                tls.useClientMode=false
                tls.needClientAuth=true
            }
            use(tls,action)
        }
    }
    @Synchronized override fun close() {
        pool.shutdownNow()
        listeners.forEach { runCatching { it.close() } }
        listeners.clear()
        sockets.forEach { runCatching { it.close() } }
    }
}
