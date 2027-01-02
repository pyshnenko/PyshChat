package com.pyshchat

import org.json.JSONObject

// A single local checkpoint. Closing the root seals it against late file/IO callbacks.
class SessionJournal(private val db: History, saved:JSONObject?) {
    private val data=saved ?: JSONObject().put("started",System.currentTimeMillis())
    private var sealed=false
    val started=data.getLong("started")
    @Volatile var access=data.optJSONObject("access")
        private set
    private val downloads=data.optJSONObject("downloads") ?: JSONObject()
    private val peers=data.optJSONObject("peers") ?: JSONObject()

    @Synchronized fun webKeys()=data.optJSONObject("webKeys")
    @Synchronized fun webKeys(value:JSONObject){
        if(!sealed)data.put("webKeys",value)
    }
    @Synchronized fun save(room:Room, resetAccess:Boolean=false, newAccess:JSONObject?=null) {
        if(sealed || !room.admitted) return
        if(resetAccess) {
            access=newAccess
            data.put("access",newAccess)
        }
        data.put("groupSequence",true).put("origin",room.origin).put("routingOwner",room.routingOwner)
            .put("previousThrough",room.previousThrough).put("roomDM",room.roomDM).put("roomLimit",room.roomLimit)
        data.put("session",room.attempt).put("device",room.identity.id).put("hosting",room.hosting)
            .put("roomId",room.roomId).put("ownerId",room.ownerId).put("name",room.name)
            .put("host",room.host).put("port",room.port).put("title",room.title)
            .put("downloads",downloads).put("peers",peers)
        db.checkpoint(data)
    }
    @Synchronized fun permissions(value:JSONObject) {
        if(sealed)return
        access=value
        data.put("access",value)
        db.checkpoint(data)
    }
    @Synchronized fun peer(id:String, enabled:Boolean) {
        if(sealed || peers.has(id)==enabled)return
        if(enabled)peers.put(id,true) else {peers.remove(id); downloads.remove(id)}
        db.checkpoint(data)
    }
    @Synchronized fun pendingPeers()=peers.keys().asSequence().toList()
    @Synchronized fun pending(peer:String)=downloads.optJSONObject(peer)?.keys()?.asSequence()?.toList().orEmpty()
    @Synchronized fun download(peer:String,key:String,enabled:Boolean) {
        if(sealed)return
        val keys=downloads.optJSONObject(peer) ?: JSONObject()
        if(keys.has(key)==enabled)return
        if(enabled)keys.put(key,true) else keys.remove(key)
        downloads.put(peer,keys)
        db.checkpoint(data)
    }
    @Synchronized fun finish() {
        sealed=true
        db.clearSession()
    }
}
