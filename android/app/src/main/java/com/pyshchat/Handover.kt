package com.pyshchat

import org.json.JSONObject
import java.io.Closeable
import java.util.concurrent.ConcurrentHashMap

// Short-lived state of a single, explicitly approved Android handover.
// The standby listener never serves history or accepts JOIN before activation.
internal class Handover(val id:String, val target:String, val latest:Long,
                        val plan:JSONObject?=null) : Closeable {
    @Volatile var phase="offer"
    @Volatile var inventory:JSONObject?=null
    @Volatile var address=plan?.getString("address").orEmpty()
    @Volatile var port=0
    @Volatile var reply=""
    var checking=false
    @Volatile var listener:Transport?=null
    @Volatile var relay:Relay?=null
    @Volatile var timeout:java.util.concurrent.ScheduledFuture<*>?=null
    val redirect=java.util.concurrent.CountDownLatch(1)
    val ready=ConcurrentHashMap<String,Link>()
    fun policy(peer:String):JSONObject? {
        val current=plan ?: return null
        val attempt=if(peer==target)current.getString("targetAttempt")
            else current.getJSONObject("access").getJSONObject("grants").optString(peer)
        return JSONObject().put("id",id).put("target",target).put("phase",phase)
            .put("latest",latest).put("attempt",attempt)
    }
    fun packet(stage:String=phase) = JSONObject().put("id",id).put("target",target).put("latest",latest)
        .put("phase",stage).put("bytes",inventory?.optLong("bytes") ?: 0)
        .put("inventory",inventory?.optString("inventory")).put("address",address).put("port",port)
    fun response()=JSONObject().put("id",id).put("state",reply).put("port",port)
    fun checkEndpoint(transport:Transport, roomId:String, commit:((Link)->Unit)?=null) {
        transport.connect(address,port,target) { link ->
            verifyPin(target,link.peer())
            link.send(JSONObject().put("op","PROBE").put("id",id).put("roomId",roomId))
            val ack=link.read()
            require(ack.getString("id")==id && ack.getString("roomId")==roomId && ack.optBoolean("ready"))
            commit?.invoke(link)
        }
    }
    override fun close() {
        timeout?.cancel(false)
        listener?.close()
        relay?.close()
    }
}
