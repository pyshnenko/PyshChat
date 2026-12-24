package com.pyshchat

import android.content.Context
import android.net.nsd.*
import java.net.*
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

@Suppress("DEPRECATION")
class Discovery(ctx: Context, private val found: ((JSONObject) -> Unit)? = null) : NsdManager.DiscoveryListener, NsdManager.RegistrationListener {
    private val nsd=ctx.getSystemService(NsdManager::class.java)!!
    private val type="_pyshchat._tcp"
    val rooms=ConcurrentHashMap<String,JSONObject>()
    @Volatile var info=""
    @Volatile private var scanning=false
    private var published=false
    fun addresses() = NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }
        .filterIsInstance<Inet4Address>().filter { it.isSiteLocalAddress }.map { it.hostAddress }
    fun scan() {
        if(scanning) return
        info="Поиск комнат в локальной сети"
        nsd.discoverServices(type,NsdManager.PROTOCOL_DNS_SD,this)
        scanning=true
    }
    fun publish(room: Room) {
        nsd.registerService(NsdServiceInfo().apply {
            serviceName=room.title
            serviceType=type
            port=room.port
            setAttribute("room",room.roomId)
            setAttribute("owner",room.ownerId)
        },NsdManager.PROTOCOL_DNS_SD,this)
        published=true
    }
    fun stop() {
        if(scanning) runCatching { nsd.stopServiceDiscovery(this) }
        if(published) runCatching { nsd.unregisterService(this) }
        scanning=false
        published=false
        rooms.clear()
        info=""
    }
    override fun onServiceFound(s: NsdServiceInfo) {
        runCatching { nsd.resolveService(s,object:NsdManager.ResolveListener {
            override fun onResolveFailed(service: NsdServiceInfo,code:Int) { info="Не удалось получить адрес · обновите поиск" }
            override fun onServiceResolved(service:NsdServiceInfo) {
                val host=service.host?.hostAddress ?: return
                if(scanning) {
                    val candidate=JSONObject().put("title",s.serviceName).put("host",host)
                    .put("ownerId",service.attributes["owner"]?.decodeToString() ?: "").put("port",service.port).put("roomId",service.attributes["room"]?.decodeToString() ?: "")
                    rooms[s.serviceName]=candidate
                    found?.invoke(candidate)
                }
            }
        }) }
    }
    override fun onServiceLost(s:NsdServiceInfo) { rooms.remove(s.serviceName) }
    override fun onStartDiscoveryFailed(t:String,c:Int) { scanning=false; info="Поиск недоступен ($c)" }
    override fun onStopDiscoveryFailed(t:String,c:Int) = Unit
    override fun onDiscoveryStarted(t:String) = Unit
    override fun onDiscoveryStopped(t:String) = Unit
    override fun onServiceRegistered(s:NsdServiceInfo) = Unit
    override fun onServiceUnregistered(s:NsdServiceInfo) = Unit
    override fun onRegistrationFailed(s:NsdServiceInfo,c:Int) { info="Объявление недоступно ($c) · используйте QR" }
    override fun onUnregistrationFailed(s:NsdServiceInfo,c:Int) = Unit
}
