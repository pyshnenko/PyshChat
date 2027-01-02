package com.pyshchat

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import org.json.*
import java.io.*
import java.util.UUID
import java.util.concurrent.*

class Room(val policy: (JSONObject)->JSONObject, val ctx: Context, val identity: Identity, val db: History, val name: String,
           @Volatile var title: String, @Volatile var host: String = "", @Volatile var port: Int = 48573,
           @Volatile var roomId: String = "", @Volatile var ownerId: String = "",
           val parent:Room?=null, val peerId:String="", saved:JSONObject?=null, private val webDialog:Boolean=false, private val temporary:Boolean=false) : Closeable {
    private var sealedChat:SealedChat?=null
    private fun withinLimit(size:Long)=size in 1..LIMIT && (if(temporary)plainSize(size) else size) in 1..fileLimit
    private val options=ctx.chatOptions()
    private val acceptDM=options.optBoolean("dm",true)
    private val receipts=options.optBoolean("receipts",true)
    @Volatile var roomDM=saved?.optBoolean("roomDM",options.optBoolean("allowDM",true)) ?: options.optBoolean("allowDM",true)
        private set
    @Volatile var roomLimit=saved?.optLong("roomLimit", -1L)?.takeIf { it in 0..LIMIT } ?: (options.optLong("fileMB",2048).coerceIn(0,2048)*1048576L)
        private set
    private val fileLimit get()=parent?.roomLimit ?: roomLimit
    private fun readReceipt()=if(receipts)db.position(local) else 0L
    private val profile=if(parent==null) ctx.getSharedPreferences("localProfile",0)
        .getString("user",null)?.let { JSONObject(it).apply { if(!options.optBoolean("photo",true))remove("photo") } } else null
    @Volatile var hosting = host.isEmpty()
        private set
    private val legacyHost=saved!=null && hosting && !saved.optBoolean("groupSequence")
    @Volatile var previousThrough=saved?.optLong("previousThrough") ?: 0L
        private set
    private val origins=ctx.getSharedPreferences("roomOrigins",0)
    @Volatile private var original=saved?.optString("origin").orEmpty()
    val origin get()=original.ifEmpty { ownerId }
    private var routing=saved?.optString("routingOwner").orEmpty()
    val routingOwner get()=routing.ifEmpty { ownerId }
    private val direct get() = parent != null
    private val dialogs = ConcurrentHashMap<String,Room>()
    private var relay:Relay?=null
    private var mediaRelay = MediaRelay { peer -> member(peer)!=null }
    @Volatile private var supportsMedia=false

    private fun reserveMedia(peer:String,target:String,request:JSONObject,socket:java.net.Socket):JSONObject {
        val result=JSONObject().put("id",request.optString("id").take(80))
        runCatching {
            check(hosting && !direct && roomDM && !stopped)
            val port=mediaRelay.reserve(peer,target,request.getString("id"),request.getString("ufrag"),socket.inetAddress)
            result.put("port",port).put("host",socket.localAddress.hostAddress)
        }
        return result
    }

    fun requestMedia(p:JSONObject,done:(JSONObject?)->Unit) {
        val target=p.getString("peerId")
        if(hosting || target==ownerId || !supportsMedia || member(target)==null){done(null);return}
        workers.execute {
            var response:JSONObject?=null
            runCatching {
                connect { link ->
                    link.socket.soTimeout=2000
                    link.send(frame(Op.TUNNEL).put("target",target).put("attempt",attempt).put("media",p))
                    response=link.read()
                }
            }
            done(response)
        }
    }

    fun paceFile(bytes:Int=65536) {
        if((parent ?: this).mediaRelay.busy() || SessionService.phone?.mediaActive==true) Thread.sleep(maxOf(1L,bytes*35L/65536L))
    }
    private val inbound=ThreadPoolExecutor(0,16,30,TimeUnit.SECONDS,SynchronousQueue())
    @Volatile private var relayed=false
    @Volatile private var fileRelay=false
    @Volatile private var relayNoticeUntil=0L
    @Volatile private var keyChanged=false
    private fun route()=when {
        webDialog -> if(parent!!.hosting)"direct" else "webRelay"
        keyChanged -> "keyChanged"
        !allowed() -> "offline"
        now()-lastContact>=25000 -> "checking"
        relayed -> "relay"
        fileRelay || now()<relayNoticeUntil -> "fileRelay"
        else -> "direct"
    }
    @Volatile private var directPort=0
    @Volatile private var lastRoster=0L
    @Volatile private var lastContact=0L
    private fun now()=android.os.SystemClock.elapsedRealtime()
    private fun member(peer:String):JSONObject? {
        if(!roomDM || !admitted || stopped || peer==identity.id || now()-lastRoster>35000) return null
        val list=directory
        return (0 until list.length()).map { list.getJSONObject(it) }
            .firstOrNull { it.getString("id")==peer && !it.optBoolean("noDM") && it.optBoolean("online") && (it.has("endpoint") || it.optBoolean("browser")) }
    }
    private fun allowed() = !stopped && (parent==null || parent.member(peerId)!=null)
    @Synchronized fun disconnect(peer:String) {
        move?.let { cancel(it,"Состав комнаты изменился. Передача отменена.") }
        directory=JSONArray((0 until directory.length()).mapNotNull { directory.optJSONObject(it) }.filterNot { it.getString("id")==peer })
        toRestore.remove(peer)
        journal.peer(peer,false)
        closeBridges(peer)
        browser?.revoke(peer)
        relay?.revoke(peer)
        mediaRelay.revoke(peer)
        notifyPeers()
        dialogs.remove(peer)?.let { it.alert("cancel"); it.close() }
    }
    fun channel(peer:String):Room {
        if(peer.isEmpty()) return this
        return checkNotNull(dialogs[peer]).also { check(admitted && !stopped) }
    }
    // Ephemeral signalling only: never write invitations or SDP to history.
    private val calls=ArrayBlockingQueue<Pair<Long,JSONObject>>(if(direct)8 else 32)
    private fun nextCall():JSONObject? {
        while(true){
            val (time,data)=calls.poll() ?: return null
            if(now()-time<30000)return data
        }
    }
    fun callAvailable()=direct && allowed()
    fun callPhoto()=parent?.member(peerId)?.optString("photo")
    fun logCall(event:JSONObject)=db.logCall(local,event.put("after",db.latest(local)))
    private fun receiveCall(signal:JSONObject){
        if(callAvailable() && signal.toString().length<=18000)
            SessionService.phone?.receive(this,signal)
    }
    fun sendCall(signal:JSONObject){
        check(direct && allowed() && signal.toString().length<=18000)
        if(webDialog && hosting)parent!!.browser?.call(identity.id,peerId,signal)
        else {
            check(calls.offer(now() to (sealedChat?.sealCall(signal,identity.id) ?: signal)))
            wake()
            notifyPeers()
        }
    }
    fun openDialog(peer:String) {
        check(member(peer)!=null)
        workers.execute { runCatching { dialog(peer) } }
    }
    // One shared listener per device. Only a selected or invited pair starts a sync loop.
    @Synchronized private fun dialog(peer:String):Room {
        check(acceptDM)
        val other=checkNotNull(member(peer))
        dialogs[peer]?.let { return it }
        if(other.optBoolean("browser")){
            val child=Room(policy,ctx,identity,db,name,other.getString("name"),
                if(hosting)"" else host,port,roomId,ownerId,this,peer,webDialog=true)
            if(!hosting)child.sealedChat=checkNotNull(agreement).agree(identity.id,peer,other.getString("spki"))
            if(!hosting)journal.peer(peer,true)
            child.start()
            dialogs[peer]=child
            return child
        }
        val listener=ask("route",JSONObject().put("owner",routingOwner).put("self",identity.id).put("other",peer)).getString("hostId")
        val address=other.getJSONObject("endpoint")
        val child=Room(policy,ctx,identity,db,name,other.getString("name"),
            if(listener==identity.id) "" else address.getString("address"),address.getInt("port"),
            roomId,listener,this,peer)
        check(member(peer)!=null)
        dialogs[peer]=child
        child.start()
        journal.peer(peer,true)
        notifyPeers()
        return child
    }
    private fun acceptDirect(link:Link,viaRelay:Boolean=false,expected:String?=null) {
        val peer=link.peer()
        verifyPin(expected,peer)
        val hello=link.read()
        require(hello.getString("roomId")==roomId && hello.getString("target")==identity.id)
        val child=dialog(peer)
        when(hello.getString("kind")){
            "wake" -> require(!child.hosting)
            "sync" -> { require(child.hosting); child.relayed=viaRelay; child.serve(link,peer) }
            "file" -> {
                child.fileRelay=viaRelay
                if(viaRelay)child.relayNoticeUntil=now()+6000
                try { child.serveFile(link,peer) } finally { child.fileRelay=false }
            }
            else -> error("Unknown channel")
        }
    }
    private fun peerLink(kind:String, action:(Link)->Unit) {
        val group=checkNotNull(parent)
        val endpoint=checkNotNull(group.member(peerId)).getJSONObject("endpoint")
        val address=if(peerId==group.ownerId)group.host else endpoint.getString("address")
        var established=false
        fun exchange(link:Link,viaRelay:Boolean) {
            verifyPin(peerId,link.peer())
            check(allowed())
            link.send(JSONObject().put("roomId",roomId).put("target",peerId).put("kind",kind))
            established=true
            if(kind=="sync")relayed=viaRelay
            if(kind=="file") {
                fileRelay=viaRelay
                if(viaRelay)relayNoticeUntil=now()+6000
            }
            try { action(link) } finally { if(kind=="file")fileRelay=false }
        }
        try {
            transport.connect(address,endpoint.getInt("port"),peerId) { exchange(it,false) }
        } catch(e:java.io.IOException) {
            if(established || e is javax.net.ssl.SSLException || !allowed() || peerId==group.ownerId) throw e
            val ticket=group.requestTunnel(peerId)
            transport.connect(if(group.hosting)"127.0.0.1" else group.host,
                ticket.getInt("port"),peerId,ticket.getString("token")) { exchange(it,true) }
        }
    }
    private fun requestTunnel(target:String):JSONObject {
        if(hosting) return checkNotNull(relay).offer(identity.id,target).also {notifyPeers()}
        var offer:JSONObject?=null
        connect { link ->
            link.send(frame(Op.TUNNEL).put("target",target).put("attempt",attempt))
            offer=link.read()
        }
        return checkNotNull(offer)
    }
    private fun acceptTickets(tickets:JSONArray) {
        for(i in 0 until tickets.length()) {
            val ticket=tickets.getJSONObject(i)
            val peer=ticket.getString("peer")
            if(member(peer)==null)continue
            runCatching {
                inbound.execute {
                    runCatching {
                        transport.connect(host,ticket.getInt("port"),null,ticket.getString("token"),true) {
                            acceptDirect(it,true,peer)
                        }
                    }
                }
            }
        }
    }
    private fun serveFile(link:Link,peer:String) {
        require(peer==peerId)
        try {
            while(allowed()) {
                val req=link.read()
                require(req.getString("op")=="GET")
                val m=db.find(local,req.getString("key"))
                require(m.getString("sender")==identity.id && allowed())
                sendBlock(link,req,m)
            }
        } finally { outgoingFiles.remove(link) }
    }
    private fun sendBlock(link:Link,req:JSONObject,m:JSONObject) {
        require(withinLimit(m.getLong("size")))
        val pos=offset(m.getString("version"),req.getString("version"),req.getLong("pos"),m.getLong("size"))
        outgoingFiles.add(link)
        val bytes=block(file(m),pos,m.getLong("size"))
        link.send(JSONObject().put("version",m.getString("version")).put("pos",pos),bytes)
        sentBytes.addAndGet(bytes.size.toLong())
    }
    val hotspot = Hotspot(ctx)
    private val transport = Transport(identity,ctx)
    private val workers = ScheduledThreadPoolExecutor(2).apply {
        setExecuteExistingDelayedTasksAfterShutdownPolicy(false)
        removeOnCancelPolicy=true
    }
    private val transfers = Executors.newScheduledThreadPool(2)
    private val trust = ctx.getSharedPreferences("trust",0)
    val attempt = saved?.getString("session") ?: UUID.randomUUID().toString()
    val journal:SessionJournal=parent?.journal ?: SessionJournal(db,saved)
    private val agreement by lazy { runCatching { WebAgreement(attempt,journal) }.getOrNull() }
    @Volatile var phase="connecting"
    private var failures=0
    private var idle=0
    @Volatile private var retries=0
    @Volatile private var latency=-1L
    private val sentBytes=java.util.concurrent.atomic.AtomicLong()
    private val receivedBytes=java.util.concurrent.atomic.AtomicLong()
    // Only negotiated SYNC sockets may receive wake frames, never file streams.
    private val endSubscribers=ConcurrentHashMap.newKeySet<Link>()
    private val subscribers=ConcurrentHashMap<Link,java.util.concurrent.atomic.AtomicBoolean>()
    private fun notifyPeers(except:Link?=null) {
        subscribers.forEach { (link,pending) ->
            if(link!==except && pending.compareAndSet(false,true)) {
                runCatching { inbound.execute {
                    try { link.send(JSONObject().put("op","WAKE")) }
                    catch(_:Exception) { runCatching { link.close() } }
                    finally { pending.set(false) }
                } }.onFailure { pending.set(false) }
            }
        }
    }
    var alerts: (JSONObject)->Unit = {}
    private fun alert(kind:String,data:JSONObject=JSONObject()) {
        if(stopped)return
        val root=parent ?: this
        runCatching { root.alerts(data.put("kind",kind).put("session",root.attempt)
            .put("channel",attempt).put("peerId",peerId).put("title",title)) }
    }
    val notificationKey get()=local
    fun unreadMessage(key:String,position:Long):Boolean {
        val first=unread().second
        return first>0 && position>=first && db.visible(local,key)!=null
    }
    fun unread()=db.unread(local,direct && hosting,identity.id)
    private var initialized=false
    @Synchronized private fun initializeReads(baseline:Long=0) {
        if(initialized)return
        db.initialize(local,direct && hosting,baseline)
        if(direct || hosting)rememberTitle()
        initialized=true
    }
    fun readChanged(session:String,position:Long){
        val channel=if(session==attempt)this else dialogs.values.firstOrNull { it.attempt==session } ?: return
        if(!channel.admitted || position<=0)return
        channel.db.advance(channel.local,position)
        channel.alert("read")
        if(channel.hosting)channel.notifyPeers() else channel.wake()
    }
    private val outgoingFiles=ConcurrentHashMap.newKeySet<Link>()
    private val signal=Semaphore(0)
    @Volatile private var search:Discovery?=null
    private var searchSince=0L
    private val toRestore=if(parent==null)ConcurrentHashMap.newKeySet<String>().also { it.addAll(journal.pendingPeers()) } else mutableSetOf()
    fun networkChanged() {
        wake()
        dialogs.values.forEach { it.wake() }
    }
    fun wake() {
        if(signal.availablePermits()==0)signal.release()
    }
    private fun pause(ms:Long) {
        signal.tryAcquire(ms,TimeUnit.MILLISECONDS)
    }
    private fun rediscover(){
        if(direct || roomId.isEmpty() || ownerId.isEmpty())return
        if(search==null || now()-searchSince>60000) {
            search?.stop()
            searchSince=now()
            search=Discovery(ctx) { candidate ->
                if(candidate.optString("roomId")==roomId && candidate.optString("ownerId")==ownerId &&
                    (candidate.optString("host")!=host || candidate.optInt("port")!=port)) wake()
            }
            runCatching { search?.scan() }
            if(stopped){search?.stop();return}
        }
        val next=ask("rediscover",JSONObject().put("roomId",roomId).put("ownerId",ownerId)
            .put("host",host).put("port",port).put("rooms",JSONArray(search?.rooms?.values?.take(64).orEmpty())))
        if(next.has("address")){
            host=next.getString("address")
            port=next.getInt("port")
        }
    }
    private fun resumeFiles() {
        // A retry may have fired while waiting for admission. Reconcile the
        // journal once per new connection; active prevents duplicate workers.
        for(key in journal.pending(peerId))runCatching { download(key) }
    }
    private fun restoreDialogs() {
        for(peer in toRestore)if(member(peer)!=null && toRestore.remove(peer))workers.execute {
            runCatching { dialog(peer) }.onFailure { if(!stopped)toRestore.add(peer) }
        }
    }
    fun onlineCount():Int {
        if(now()-lastRoster>35000)return 1
        val roster=directory
        return (0 until roster.length()).count { roster.optJSONObject(it)?.optBoolean("online")==true }.coerceAtLeast(1)
    }
    fun reconnecting()=phase in setOf("reconnecting","offline","discovering")
    fun statistics():JSONObject {
        val channels=listOf(this)+dialogs.values.toList()
        return JSONObject().put("seconds",maxOf(0,(System.currentTimeMillis()-journal.started)/1000))
            .put("relayed",dialogs.values.count { it.relayed || it.fileRelay })
            .put("retries",channels.sumOf { it.retries }).put("latency",latency)
            .put("queued",channels.sumOf { db.queued(it.local) })
            .put("transfers",channels.sumOf { it.active.size+it.outgoingFiles.size })
            .put("sentBytes",channels.sumOf { it.sentBytes.get() })
            .put("receivedBytes",channels.sumOf { it.receivedBytes.get() })
    }
    private fun ask(kind:String, data:JSONObject) = policy(JSONObject().put("kind",kind)
        .put("session",attempt).put("data",data))
    private val typing=ConcurrentHashMap<String,Long>()
    private fun typingIds():List<String> {
        val time=now()
        typing.entries.forEach { if(it.value<=time) typing.remove(it.key,it.value) }
        return typing.keys.toList()
    }
    fun setTyping(active:Boolean) {
        if(active)typing[identity.id]=now()+4500 else typing.remove(identity.id)
        if(hosting)notifyPeers() else wake()
    }
    fun draft(value:String?=null):String? {
        if(value!=null)db.draft(local,value)
        return db.draft(local)
    }
    private fun normalize(m: JSONObject) = ask("local",JSONObject().put("message",m)
        .put("sender",identity.id).put("name",name))
    @Volatile private var directory = JSONArray()
    private val progress = ConcurrentHashMap<String,Long>()
    private val active = ConcurrentHashMap.newKeySet<String>()
    private val dir = (if(temporary)File(ctx.cacheDir,"web-"+attempt) else File(ctx.filesDir,"attachments")).apply { mkdirs() }
    @Volatile var status = "Подключение"
    @Volatile var error = ""
    @Volatile var admitted = false
    @Volatile private var stopped = false
    private val local get() = if(direct) "dm:"+parent!!.origin+roomId+peerId else (if (identity.id==origin) "server:" else "client:") + origin + roomId
    private fun latest()=if(direct && hosting)db.latest(local) else db.cursor(local)
    private fun eventsAfter(cursor:Long,limit:Int):List<JSONObject>{
        val column=if(direct)"rowid" else "seq"
        return db.list(local,"$column > $cursor","$column LIMIT $limit").onEach {
            if(!direct)it.put("row",it.getLong("seq"))
        }
    }
    // The direct-chat listener survives a change of group server.
    @Volatile private var serverTransport:Transport?=null
    @Volatile private var move:Handover?=null
    @Volatile private var retiring:Handover?=null
    @Volatile private var moveNotice=""
    private val moveLock=Any()
    private fun canMove()= !direct && admitted && !stopped && phase=="connected" &&
        browser==null && !mediaRelay.busy() && SessionService.phone?.busy()!=true &&
        active.isEmpty() && outgoingFiles.isEmpty() && db.queued(local)==0L &&
        dialogs.values.none { it.active.isNotEmpty() || it.outgoingFiles.isNotEmpty() }

    fun handover(p:JSONObject) {
        require(p.getString("session")==attempt && !direct && admitted && !stopped)
        val action=p.getString("action")
        if(action=="dismiss"){moveNotice="";return}
        if(action=="offer"){
            check(hosting && identity.id==p.getString("owner"))
            if(!canMove()){
                moveNotice="Завершите звонки и передачу файлов, затем повторите."
                return
            }
            val h=Handover(UUID.randomUUID().toString(),p.getString("target"),latest(),p.getJSONObject("plan"))
            synchronized(moveLock){ check(move==null);move=h;moveNotice="" }
            workers.execute {
                runCatching {
                    h.inventory=db.inventory(local)
                    check(h.latest==latest())
                    notifyPeers()
                }.onFailure { cancel(h,"История изменилась. Повторите передачу.") }
            }
            expire(h,90,"offer")
            return
        }
        val h=checkNotNull(move)
        require(h.id==p.getString("id"))
        if(action=="cancel" && hosting){cancel(h,"Передача отменена");return}
        synchronized(moveLock) {
            check(move===h && !hosting && h.target==identity.id && h.phase=="offer")
            if(action=="decline"){h.reply="declined";h.phase="preparing";wake();return}
            check(action=="accept")
            if(!canMove()){
                moveNotice="Дождитесь синхронизации и завершите звонки и передачу файлов."
                return
            }
            moveNotice=""
            h.phase="preparing"
            h.reply="preparing"
            expire(h,610,"preparing")
        }
        wake()
        workers.execute {
            try { prepare(h) } catch(_:Exception) {
                if(move===h){
                    h.reply="failed"
                    moveNotice="Не удалось подготовить историю, файлы или порт. Комната осталась на прежнем телефоне."
                    wake()
                }
            }
        }
    }
    private fun expire(h:Handover,seconds:Long,phase:String){
        h.timeout?.cancel(false)
        h.timeout=workers.schedule({
            if(move===h && h.phase==phase)cancel(h,"Время ожидания истекло. Передача отменена.")
        },seconds,TimeUnit.SECONDS)
    }
    private fun cancel(h:Handover,notice:String){
        synchronized(moveLock){
            if(move!==h || h.phase=="switching")return
            move=null
            if(notice.isNotEmpty())moveNotice=notice
        }
        h.close()
        notifyPeers()
        wake()
    }
    private fun prepare(h:Handover) {
        check(latest()==h.latest)
        val missing=mutableListOf<JSONObject>()
        val inventory=db.inventory(local) { m ->
            check(move===h && !stopped)
            val f=file(m)
            if(!f.isFile)missing.add(m)
            else check(f.length()==m.getLong("size") && f.version()==m.getString("version"))
        }
        check(inventory.getString("inventory")==h.inventory!!.getString("inventory"))
        check(missing.sumOf { it.getLong("size") } <= dir.usableSpace)
        for(m in missing){
            check(move===h && !stopped && latest()==h.latest)
            val key=m.key()
            download(key)
            while(active.contains(key) && move===h && !stopped) Thread.sleep(150)
            check(file(m).isFile)
        }
        synchronized(moveLock) {
            check(move===h && !stopped && canMove() && latest()==h.latest)
            val standby=Transport(identity,ctx)
            h.listener=standby
            h.relay=Relay()
            h.port=standby.listen { link ->
                val peer=link.peer()
                if(hosting && serverTransport===standby)serve(link,peer)
                else if(move===h && !stopped)acceptProbe(h,link,peer)
            }
            h.reply="ready"
            h.phase="verifying"
            expire(h,60,"verifying")
        }
        wake()
    }
    private fun acceptProbe(h:Handover,link:Link,peer:String){
        val probe=link.read()
        check(probe.optString("op")=="PROBE" && probe.optString("id")==h.id && probe.optString("roomId")==roomId)
        check(peer==ownerId || (0 until directory.length()).any {directory.optJSONObject(it)?.optString("id")==peer})
        link.send(JSONObject().put("ready",true).put("id",h.id).put("roomId",roomId))
        if(peer!=ownerId)return
        val request=link.read()
        require(request.optString("op")=="PREPARE" && request.optString("id")==h.id)
        val access=ask("handoverAccess",JSONObject().put("access",request.getJSONObject("access"))
            .put("owner",peer).put("target",identity.id))
        synchronized(moveLock){
            check(!hosting && move===h && h.reply=="ready" && h.phase=="verifying" && canMove() && latest()==h.latest)
            h.phase="switching"
        }
        try {
            // Materialize and validate the new ACL before the old server steps down.
            ask("handoverRole",JSONObject().put("access",access))
            link.send(JSONObject().put("prepared",h.id))
            val commit=link.read()
            require(commit.optString("op")=="ACTIVATE" && commit.optString("id")==h.id)
        } catch(e:Exception){
            synchronized(moveLock) { h.phase="verifying";h.reply="failed" }
            runCatching { ask("handoverRole",JSONObject()) }
            wake()
            throw e
        }
        synchronized(SessionService.Companion) {
            synchronized(moveLock) {
                check(SessionService.room===this && !hosting && move===h && h.reply=="ready" && !stopped && latest()==h.latest)
                check(db.queued(local)==0L)
                serverTransport=h.listener
                relay=h.relay
                h.listener=null
                h.relay=null
                changeRole(h,access)
            }
        }
        link.send(JSONObject().put("active",h.id))
    }

    private fun changeRole(h:Handover,access:JSONObject?){
        val promote=access!=null
        val old=ownerId
        original=origin
        routing=routingOwner
        previousThrough=h.latest
        h.timeout?.cancel(false)
        // A validated migration binds this device's existing local archive
        // to the new endpoint. Never accept an archive key from the network.
        origins.edit().putString(roomId+h.target,origin).apply()
        // Only advance a pre-existing room pin, never create permanent trust
        // for a one-time admission or copy device-level guest permissions.
        if(trust.getString("room:"+roomId,null)==old)trust.edit().putString("room:"+roomId,h.target).apply()
        ownerId=h.target
        port=h.port
        host=if(promote)"" else h.address
        hosting=promote
        status=if(promote)"Комната открыта" else "Подключаемся к новому серверу…"
        phase=if(promote)"connected" else "connecting"
        failures=0
        latency=-1L
        journal.save(this,true,access)
        move=null
        val members=directory
        val nextName=(0 until members.length()).mapNotNull { members.optJSONObject(it) }
            .firstOrNull { it.optString("id")==h.target }?.optString("name")
        moveNotice=if(promote)"Теперь этот телефон ведёт комнату." else if(!nextName.isNullOrBlank())"Теперь комнату ведёт $nextName." else "Управление комнатой передано."
        SessionService.discovery?.stop()
        if(promote) runCatching { SessionService.discovery?.publish(this) }
        wake()
    }
    private fun invitation(h:Handover,peer:String):JSONObject? {
        if(h.inventory==null)return null
        if(peer==h.target)return h.packet("offer")
        if(h.phase=="verifying" && h.plan!!.getJSONObject("access").getJSONObject("grants").has(peer))
            return h.packet("verifying")
        return null
    }
    // Reached only after the regular v1 SYNC authorization for this peer.
    private fun hostStep(link:Link,peer:String,req:JSONObject):JSONObject? {
        val h=move ?: return null
        if(!hosting || h.plan==null)return null
        if(h.latest!=latest()){cancel(h,"В чате появились новые сообщения. Повторите передачу.");return null}
        val response=req.optJSONObject("handoverStep") ?: return invitation(h,peer)
        if(response.optString("token")!=h.id)return invitation(h,peer)
        when(response.optString("state")){
            "changed" -> cancel(h,"Состав комнаты изменился. Повторите передачу.")
            "declined" -> cancel(h,"Участник отказался вести комнату.")
            "failed" -> cancel(h,"Не удалось проверить связь или передать файлы. Сервер не изменился.")
            "preparing" -> if(h.phase=="offer"){
                h.phase="preparing"
                expire(h,600,"preparing")
            }
            "ready" -> {
                synchronized(moveLock){
                    if(move!==h || h.phase=="switching")return null
                    if(response.has("port") && h.phase!="verifying"){
                        h.port=response.getInt("port")
                        h.phase="verifying"
                        expire(h,45,"verifying")
                        notifyPeers()
                    }
                    if(h.phase=="verifying"){
                        h.ready[peer]=link
                        if(h.ready.size==h.plan.getJSONObject("access").getJSONObject("grants").length() && !h.checking){
                            h.checking=true
                            workers.execute { commit(h) }
                        }
                    }
                }
            }
        }
        return if(move===h)invitation(h,peer) else null
    }
    private fun commit(h:Handover) {
        var switched=false
        try {
            h.checkEndpoint(transport,roomId){ link ->
                val plan=ask("handoverPlan",JSONObject().put("owner",identity.id).put("target",h.target))
                check(plan.toString()==h.plan.toString())
                link.send(JSONObject().put("op","PREPARE").put("id",h.id).put("access",plan.getJSONObject("access")))
                check(link.read().optString("prepared")==h.id)
                check(ask("handoverPlan",JSONObject().put("owner",identity.id).put("target",h.target)).toString()==plan.toString())
                synchronized(SessionService.Companion){
                    synchronized(moveLock) {
                        check(SessionService.room===this && hosting && move===h && canMove() && h.latest==latest())
                        check(h.ready.values.all { it in endSubscribers && !it.socket.isClosed })
                        h.phase="switching"
                        retiring=h
                        // Persist our demotion before authorizing another server.
                        // A lost acknowledgement must never resurrect the old host.
                        changeRole(h,null)
                        switched=true
                    }
                }
                link.send(JSONObject().put("op","ACTIVATE").put("id",h.id))
                check(link.read().optString("active")==h.id)
            }
        } catch(_:Exception){
            if(!switched){cancel(h,"Новый сервер недоступен или состав комнаты изменился. Передача отменена.");return}
            moveNotice="Нет подтверждения от нового сервера. Восстанавливаем связь…"
        }
        if(switched && !stopped){
            for((peer,link) in h.ready)if(peer!=h.target)runCatching {
                link.send(JSONObject().put("op","MOVE").put("handover",h.packet("switching")))
            }
            h.redirect.countDown()
            serverTransport?.close()
            serverTransport=null
            retiring=null
            relay?.close()
            relay=null
            mediaRelay.close()
            mediaRelay=MediaRelay { peer -> member(peer)!=null }
            runCatching { ask("handoverRole",JSONObject()) }
            if(!stopped)startClient()
        }
    }
    private fun follow(packet:JSONObject) {
        val p=ask("handoverPacket",packet)
        synchronized(SessionService.Companion) {
            synchronized(moveLock) {
                val h=checkNotNull(move)
                check(!hosting && SessionService.room===this && !stopped && h.reply=="ready" && h.target!=identity.id)
                check(p.getString("phase")=="switching" && p.getString("id")==h.id && p.getString("target")==h.target &&
                    h.address==p.getString("address") && h.port==p.getInt("port") && h.latest==p.getLong("latest"))
                changeRole(h,null)
            }
        }
    }
    private fun guestStep(raw:JSONObject?){
        if(hosting || stopped)return
        if(raw==null){
            move?.let { if(it.plan==null)cancel(it,when(it.reply){
                "failed" -> moveNotice
                "declined" -> ""
                else -> "Передача управления отменена."
            }) }
            return
        }
        val p=ask("handoverPacket",raw)
        val key=p.getString("id")
        if(move?.id==key)return
        val target=p.getString("target")
        check(target!=ownerId && (0 until directory.length()).any { directory.optJSONObject(it)?.optString("id")==target })
        val h=Handover(key,target,p.getLong("latest"))
        val candidate=target==identity.id
        if(candidate){
            check(p.getString("phase")=="offer")
            h.inventory=p
        } else {
            check(p.getString("phase")=="verifying")
            h.phase="verifying"
            h.address=p.getString("address")
            h.port=p.getInt("port")
        }
        move?.let { cancel(it,"") }
        synchronized(moveLock){
            if(stopped || hosting)return
            move=h
            moveNotice=""
        }
        expire(h,if(candidate)95 else 60,h.phase)
        if(!candidate) workers.execute {
            h.reply=try {
                check(canMove())
                h.checkEndpoint(transport,roomId)
                "ready"
            }catch(_:Exception){"failed"}
            wake()
        }
    }

    private fun code(peer: String) = hash((roomId+ownerId+peer).toByteArray()).take(10)
    fun start() {
        if(!direct) directPort=transport.listen(0) { acceptDirect(it) }
        if(direct) {
            initializeReads()
            admitted=true
            if(webDialog){ if(!hosting)syncWebGuest();return }
            if(hosting){
                // The room owner can signal its own dialog on the existing client connection.
                if(!parent!!.hosting) workers.scheduleWithFixedDelay({
                    if(allowed() && now()-lastContact>25000) runCatching { peerLink("wake") {} }
                },0,4,TimeUnit.SECONDS)
                return
            }
        }
        if (hosting) {
            if(roomId.isEmpty()) roomId = UUID.randomUUID().toString()
            ownerId = identity.id
            if(legacyHost)db.migrateHost(local)
            initializeReads()
            relay=Relay()
            serverTransport=Transport(identity,ctx)
            port = serverTransport!!.listen(port) { serve(it,it.peer()) }
            admitted = true
            status = "Комната открыта"
            phase="connected"
            journal.save(this)
        } else startClient()
    }
    private class ServerMoved:IOException()
    private fun startClient() {
        workers.execute {
            while (!stopped && !hosting) {
                try {
                    if(failures>0)rediscover()
                    if(direct) peerLink("sync",::sync) else connect(::sync)
                    break
                }
                catch (_:ServerMoved) { continue }
                catch (e:Exception) {
                    if(hosting)break
                    if(ownerEnded){finishRemote();break}
                    if(stopped || phase=="closed" || phase=="rejected" || phase=="securityError") break
                    val changed = generateSequence<Throwable>(e) { it.cause }.any { it.message=="Ключ сервера изменился" }
                    if(changed) keyChanged=true
                    val decision=runCatching { ask("retry",JSONObject().put("changed",changed).put("failures",failures)) }.getOrNull()
                    if(stopped)break
                    if(changed || decision?.optBoolean("stop")==true) {
                        terminate("securityError","Ключ сервера изменился")
                        break
                    }
                    retries++
                    failures++
                    phase=decision?.optString("phase") ?: "reconnecting"
                    status=decision?.optString("status") ?: "Переподключение…"
                    if(!direct && roomId.isNotEmpty() && ownerId.isNotEmpty() && failures in 2..5) {
                        phase="discovering"
                        status="Ищем комнату…"
                    }
                    pause(decision?.optLong("delay") ?: 3000L)
                }
            }
        }
    }
    // Browser IDs belong to one admitted socket. Relay stores are separate from
    // the owner's archive; the pair is always derived from an authenticated sender.
    private val bridges=ConcurrentHashMap<String,Room>()
    private fun pair(a:String,b:String)=if(a<b)a+b else b+a
    @Synchronized private fun bridge(a:String,b:String):Room{
        check(roomDM && hosting && !direct && !stopped && a!=b)
        require(a.matches(Regex("[a-f0-9]{64}")) && b.matches(Regex("[a-f0-9]{64}")))
        val web=checkNotNull(browser)
        check(web.online(a) || web.online(b))
        if(a==identity.id || b==identity.id)return dialog(if(a==identity.id)b else a)
        val key=pair(a,b)
        return bridges.getOrPut(key){
            check(bridges.size<96)
            Room(policy,ctx,identity,History(ctx,true),name,"Web",roomId=roomId,ownerId=ownerId,
                parent=this,peerId=key,temporary=true).also { it.admitted=true }
        }
    }
    private fun webScope(peer:BrowserPeer,target:String):Room{
        peer.checkAccess()
        if(target.isEmpty())return this
        check(browser?.online(peer.id)==true)
        if(target!=identity.id){
            val other=checkNotNull(member(target))
            check(other.optBoolean("webDm") || (other.optBoolean("browser") && browser?.online(target)==true))
        }
        return bridge(peer.id,target)
    }
    private fun closeBridges(id:String){
        bridges.entries.filter { it.key.startsWith(id) || it.key.endsWith(id) }.forEach {
            if(bridges.remove(it.key,it.value))it.value.close()
        }
    }
    private fun browserPage(peer:BrowserPeer,target:String,result:JSONObject){
        val scopes=mutableMapOf("" to this)
        dialogs[peer.id]?.let { scopes[identity.id]=it }
        for((key,chat) in bridges){
            if(key.startsWith(peer.id))scopes[key.takeLast(64)]=chat
            else if(key.endsWith(peer.id))scopes[key.take(64)]=chat
        }
        val messages=JSONArray()
        var bytes=0
        var more=false
        for((id,chat) in scopes.entries.sortedBy { it.key!=target }){
            val cursor=peer.cursors[id] ?: 0L
            val rows=chat.eventsAfter(cursor,20)
            if(rows.size==20)more=true
            for(m in rows){
                m.remove("reactions")
                m.put("chat",id)
                bytes+=m.toString().toByteArray().size
                if(bytes>32000){more=true;break}
                messages.put(m)
                peer.cursors[id]=m.getLong("row")
                if(id.isEmpty())peer.after=m.getLong("row")
            }
            if(bytes>32000)break
        }
        result.put("messages",messages).put("more",more)
    }
    // A native guest uses its existing mutual TLS identity and group grant,
    // never a browser-supplied identity or the public group message stream.
    private fun serveWebPair(link:Link,peer:String,raw:JSONObject){
        val target=raw.getString("webPeer")
        check(!direct && hosting && browser?.online(target)==true)
        val op=raw.getString("op")
        require(op in listOf("GET","PUT","SYNC"))
        val after=raw.optLong("after")
        if(op=="SYNC")raw.put("after",0).put("events",true).put("read",0).remove("directPort")
        fun permit():JSONObject {
            check(browser?.online(target)==true)
            return authorize(peer,raw,link).also { check(it.getString("op")==op) }
        }
        val req=permit()
        check(member(peer)!=null)
        val chat=bridge(peer,target)
        when(op){
            "SYNC" -> {
                require(after in 0..chat.db.latest(chat.local))
                req.optJSONObject("message")?.let { chat.save(it.put("text",envelope(raw.getJSONObject("message").getString("box"))),1) }
                val next=chat.db.list(chat.local,"rowid > $after","rowid LIMIT 1").firstOrNull()
                next?.remove("reactions")
                raw.optJSONObject("call")?.let { browser?.call(peer,target,it) }
                link.send(JSONObject().put("message",next).put("call",chat.nextCall()))
            }
            "GET" -> chat.sendBlock(link,req,checkNotNull(chat.db.visible(chat.local,req.getString("key"))))
            "PUT" -> chat.upload(link,req.getJSONObject("message").put("text",envelope(raw.getJSONObject("message").getString("box")))) { permit() }
        }
    }
    private fun syncWebGuest(){
        val group=checkNotNull(parent)
        relayed=true
        workers.execute {
            while(!stopped){
                try{
                    check(allowed())
                    group.connect { link ->
                        resumeFiles()
                        while(allowed()){
                            val batch=ask("batch",JSONObject().put("attempt",group.attempt).put("after",db.cursor(local))
                                .put("queue",JSONArray(db.list(local,"seq=0","rowid LIMIT 100"))))
                            batch.optJSONObject("file")?.let { transfer(it,true) }
                            val request=batch.getJSONObject("request").put("webPeer",peerId).put("call",nextCall())
                            val channel=checkNotNull(sealedChat)
                            request.optJSONObject("message")?.let {request.put("message",channel.seal(it))}
                            link.send(request)
                            val packet=link.read()
                            packet.optJSONObject("call")?.let { runCatching { receiveCall(channel.openCall(it,peerId)) } }
                            packet.optJSONObject("message")?.let {packet.put("message",channel.open(it))}
                            val response=ask("incoming",packet)
                            lastContact=now()
                            val m=response.optJSONObject("message")
                            if(m==null)pause(1200) else {
                                require(m.getString("sender") in listOf(peerId,identity.id))
                                save(m,response.getLong("row"))
                            }
                        }
                    }
                }catch(_:Exception){if(!stopped)pause(2500)}
            }
        }
    }
    @Volatile private var browser:BrowserHost?=null
    @Synchronized fun enableWeb(enabled:Boolean){
        check(hosting && !direct && admitted && !stopped && move==null)
        if(enabled && browser==null)browser=BrowserHost(this)
        if(!enabled)stopBrowser()
    }
    @Synchronized private fun stopBrowser(){
        val old=browser
        browser=null
        old?.close()
    }
    fun browserClosed(peer:BrowserPeer){
        mediaRelay.revoke(peer.id)
        if(!stopped){
            ask("browserClosed",JSONObject().put("peer",peer.id))
            disconnect(peer.id)
            notifyPeers()
        }
    }
    private fun browserRequest(peer:BrowserPeer,req:JSONObject):JSONObject {
        check(!stopped && hosting && !direct && !peer.socket.isClosed)
        return authorize(peer.id,req.put("attempt",peer.attempt).put("v",1),null)
    }
    fun browserSync(peer:BrowserPeer,input:JSONObject):JSONObject{
        val result=JSONObject().put("v",1)
        if(!peer.admitted){
            if(peer.name.isEmpty()){
                val label=input.getString("name").trim()
                require(label.length in 1..34)
                peer.spki=input.getString("spki")
                peer.name=label+" · Web"
            }
            val decision=browserRequest(peer,frame(Op.JOIN).put("name",peer.name)).getJSONObject("reply")
            if(decision.getString("state")!="ok")return decision.put("code",code(peer.id)).put("v",1)
            peer.admitted=true
            result.put("token",peer.token).put("self",peer.id)
            notifyPeers()
        }
        val target=input.optString("chat")
        if(input.optBoolean("read") && target.isEmpty())peer.read=peer.after
        val req=frame(Op.SYNC).put("spki",peer.spki).put("after",peer.after).put("read",peer.read)
        val privateRelay=target.isNotEmpty() && target!=identity.id
        if(privateRelay&&input.has("box")){
            req.put("message",JSONObject().put("messageId",input.getString("messageId")).put("text","sealed"))
        }else if(input.has("text")){
            require(!privateRelay)
            val m=JSONObject().put("messageId",UUID.randomUUID().toString()).put("text",input.getString("text"))
                .put("sentAt",System.currentTimeMillis())
            for(field in listOf("replyTo","change","target","interaction","forwardedFrom"))
                if(input.has(field))m.put(field,input.getString(field))
            req.put("message",m)
        }
        val allowed=browserRequest(peer,req)
        peer.checkAccess()
        val members=allowed.getJSONObject("room").getJSONArray("members")
        directory=members
        lastRoster=now()
        val list=JSONArray()
        for(i in 0 until members.length()){
            val member=members.getJSONObject(i)
            val id=member.getString("id")
            if((id!=identity.id && !member.has("spki")) || !roomDM || member.optBoolean("noDM") || id==peer.id || (id!=identity.id && !member.optBoolean("browser") && !member.optBoolean("webDm")))continue
            val entry=JSONObject()
            for(field in listOf("id","name","online","browser","photo","hasPhoto","spki"))entry.put(field,member.opt(field))
            list.put(entry)
        }
        if(roomDM && target.isNotEmpty())input.optJSONObject("call")?.let {
            require(it.toString().length<=24000)
            val scope=webScope(peer,target)
            when {
                target==identity.id -> scope.receiveCall(it)
                member(target)?.optBoolean("browser")==true -> browser?.call(peer.id,target,it)
                scope.temporary -> { scope.calls.offer(now() to it); notifyPeers() }
            }
        }
        input.optJSONObject("media")?.let {
            result.put("media",reserveMedia(peer.id,target,it,peer.socket))
        }
        val signal=input.optJSONObject("signal")
        if(signal!=null && roomDM)browser?.signal(peer,target,signal)
        allowed.optJSONObject("message")?.let { message ->
            val scope=runCatching { webScope(peer,target) }.getOrNull()
            if(scope==null)result.put("error","Собеседник вышел")
            else {
                if(privateRelay)message.put("text",envelope(input.getString("box")))
                val reference=message.optString("target",message.optString("replyTo"))
                if(reference.isNotEmpty() && scope.db.visible(scope.local,reference)==null)
                    result.put("error","Сообщение уже недоступно")
                else {scope.save(message,1);notifyPeers()}
            }
        }
        if(allowed.optBoolean("changed"))notifyPeers()
        result.put("fileLimit",fileLimit).put("state","ok").put("title",title).put("owner",identity.id).put("members",list)
        val event=peer.signals.poll()
        if(event!=null)result.put("signal",event).put("messages",JSONArray()).put("more",true)
        else browserPage(peer,target,result)
        return result
    }
    fun browserFile(peer:BrowserPeer,target:String,key:String):File{
        val scope=webScope(peer,target)
        val m=checkNotNull(scope.db.visible(scope.local,key))
        require(scope.withinLimit(m.getLong("size")))
        val req=frame(Op.GET).put("key",key).put("version",m.getString("version")).put("pos",0)
        check(browserRequest(peer,req).getString("op")=="GET")
        return scope.file(m).also { check(it.isFile && it.length()==m.getLong("size")) }
    }
    fun permitsUpload(size:Long,target:String)=size in 1..LIMIT && (if(target.isNotEmpty()&&target!=identity.id)plainSize(size) else size) in 1..fileLimit
    fun browserUpload(peer:BrowserPeer,target:String,box:String?,messageId:String?,reply:String,forwarded:String,label:String,size:Long,input:InputStream){
        val scope=webScope(peer,target)
        require(label.length in 1..200 && label.isNotBlank() && permitsUpload(size,target))
        require(scope.temporary==(box!=null))
        val tmp=File.createTempFile("browser",null,ctx.cacheDir)
        try{
            require(tmp.usableSpace>size+33554432L)
            val sha=java.security.MessageDigest.getInstance("SHA-256")
            tmp.outputStream().use { out ->
                val buffer=ByteArray(65536)
                var left=size
                while(left>0){
                    peer.checkAccess()
                    val n=input.read(buffer,0,minOf(left,buffer.size.toLong()).toInt())
                    require(n>0)
                    sha.update(buffer,0,n)
                    paceFile(n)
                    out.write(buffer,0,n)
                    left-=n
                }
            }
            val message=JSONObject().put("messageId",if(scope.temporary)requireNotNull(messageId) else UUID.randomUUID().toString()).put("text",label)
                .put("size",size).put("version",digest(sha.digest())).put("sentAt",System.currentTimeMillis())
            if(forwarded.isNotBlank())message.put("forwardedFrom",forwarded.take(40))
            if(reply.isNotEmpty() && scope.db.visible(scope.local,reply)!=null)message.put("replyTo",reply)
            val m=browserRequest(peer,frame(Op.PUT).put("message",message)).getJSONObject("message")
            if(scope.temporary)m.put("text",envelope(checkNotNull(box)))
            peer.checkAccess()
            check(scope===webScope(peer,target) && tmp.renameTo(scope.file(m)))
            scope.save(m,1)
            notifyPeers()
        }finally{tmp.delete()}
    }
    private fun authorize(peer:String, req:JSONObject, link:Link?):JSONObject {
        check(allowed())
        if(direct) {
            require(peer==peerId && req.getString("op") in listOf("JOIN","SYNC"))
            if(req.getString("op")=="JOIN") req.put("name",title)
        }
        return ask("server",JSONObject()
        .put("handover",if(!direct && req.optString("op")=="SYNC")move?.policy(peer) else null)
        .put("read",if(req.optString("op")=="SYNC")readReceipt() else 0)
        .put("noDM",!acceptDM).put("showPhoto",options.optBoolean("photo",true))
        .put("roomDM",roomDM).put("fileLimit",fileLimit)
        .put("access",if(!direct && req.optString("op")=="JOIN") journal.access else null)
        .put("direct",direct).put("browser",link==null).put("observed",link?.socket?.inetAddress?.hostAddress ?: "")
        .put("wake",dialogs.containsKey(peer))
        .put("endpoint",if(direct || link==null)null else JSONObject().put("port",directPort).put("address",link.socket.localAddress.hostAddress))
        .put("ownerId",ownerId).put("ownerName",name).put("title",title)
        .put("latest",if(req.optString("op")=="SYNC") latest() else 0)
        .put("peer",peer).put("request",req).put("code",code(peer))
        .put("remember",trust.contains("guest:"+peer)))
    }
    private fun serve(link:Link,peer:String){
        try { serveRequests(link,peer) }
        finally {
            outgoingFiles.remove(link)
            endSubscribers.remove(link)
            if(subscribers.remove(link)!=null)notifyPeers()
        }
    }
    private fun serveRequests(link: Link,peer:String) {
        var events=false
        var supportsEnd=false
        var firstSync=true
        if(!direct) link.send(JSONObject().put("mediaRelay",true).put("roomId",roomId).put("hostId",identity.id).put("ownerId",ownerId))
        while(!stopped) {
            val raw=link.read()
            if(!hosting) {
                // Keep the last SYNC link alive until its redirect is flushed.
                val migration=retiring
                if(migration!=null && migration.ready[peer]===link) migration.redirect.await(15,TimeUnit.SECONDS)
                return
            }
            if(raw.has("webPeer")){serveWebPair(link,peer,raw);continue}
            val req=authorize(peer,raw,link)
            if(req.getString("op")=="REMOVED") {
                link.send(req.getJSONObject("reply"))
                return
            }
            when(Op.valueOf(req.getString("op"))) {
                Op.TUNNEL -> {
                    val target=req.getString("target")
                    check(roomDM && member(peer)!=null && (if(target==identity.id)acceptDM else member(target)!=null))
                    raw.optJSONObject("media")?.let {
                        link.send(reserveMedia(peer,target,it,link.socket))
                        return
                    }
                    link.send(checkNotNull(relay).offer(peer,req.getString("target")))
                    notifyPeers()
                    return
                }
                Op.JOIN -> {
                    events=raw.optBoolean("events")
                    supportsEnd=!direct && events && raw.optBoolean("roomEnd")
                    val answer=req.getJSONObject("reply").put("events",events)
                    if(!direct && answer.optString("state")=="ok")answer.put("baseline",latest())
                        .put("routingOwner",routingOwner).put("previousThrough",previousThrough)
                    link.send(answer)
                }
                Op.SYNC -> {
                    if(direct)raw.optJSONObject("call")?.let(::receiveCall)
                    if(events) link.socket.soTimeout=40000
                    val fresh=events && subscribers.putIfAbsent(link,java.util.concurrent.atomic.AtomicBoolean())==null
                    if(fresh && supportsEnd)endSubscribers.add(link)
                    if(fresh || req.optBoolean("changed"))notifyPeers(link)
                    lastContact=now()
                    if(!direct) { directory=req.getJSONObject("room").getJSONArray("members"); lastRoster=now(); restoreDialogs() }
                    else if(firstSync)resumeFiles()
                    firstSync=false
                    req.optJSONObject("message")?.let { save(it,1,requireHost=true) }
                    val pulse=raw.optLong("typing")
                    val old=typing[peer]
                    if(pulse>0) {
                        if(old==null || old-now()<3000) {
                            typing[peer]=now()+4500
                            notifyPeers(link)
                        }
                    } else if(typing.remove(peer)!=null)notifyPeers(link)
                    val after=req.getLong("after")
                    val next=eventsAfter(after,1).firstOrNull()
                    next?.remove("reactions")
                    val outgoing=req.getJSONObject("room")
                    // Legacy Android guests must not offer plaintext web dialogs.
                    if(!direct && !raw.has("spki")){
                        val list=outgoing.getJSONArray("members")
                        outgoing.put("members",JSONArray((0 until list.length()).map {list.getJSONObject(it)}.filterNot {it.optBoolean("browser")}))
                    }
                    val handover=if(supportsEnd)hostStep(link,peer,req) else null
                    link.send(JSONObject().put("handover",handover).put("call",if(direct)nextCall() else null).put("typing",JSONArray(typingIds().filter { it!=peer })).put("message",next).put("room",outgoing).put("offers",relay?.take(peer)).put("webChats",JSONArray(bridges.keys.filter { it.startsWith(peer)||it.endsWith(peer) }.map { if(it.startsWith(peer))it.takeLast(64) else it.take(64) })))
                }
                Op.GET -> {
                    val m=db.find(local,req.getString("key"))
                    sendBlock(link,req,m)
                }
                Op.PUT -> upload(link,req.getJSONObject("message")) { authorize(peer,raw,link) }
            }
        }
    }
    private fun file(m: JSONObject) = File(dir,attachmentName(local,m))
    private fun part(m: JSONObject) = File(file(m).path+".part")
    private fun block(f: File, pos: Long, size: Long) = RandomAccessFile(f,"r").use {
        paceFile(minOf(BLOCK.toLong(),size-pos).toInt())
        it.seek(pos)
        ByteArray(minOf(BLOCK.toLong(),size-pos).toInt()).also(it::readFully)
    }
    private fun receive(link: Link,m: JSONObject,pos: Long) {
        val size = m.getLong("size")
        receiveBlock(link.input,part(m),file(m),pos,size,m.getString("version"))
        receivedBytes.addAndGet(minOf(BLOCK.toLong(),size-pos))
    }
    private fun upload(link: Link,m: JSONObject,authorize: ()->Unit) {
        val key = m.key()
        require(active.add(key))
        try {
            val size = m.getLong("size")
            require(withinLimit(size))
            while(!file(m).exists()) {
                authorize()
                val pos = part(m).length()
                link.send(JSONObject().put("pos",pos).put("version",m.getString("version")))
                receive(link,m,pos)
            }
            authorize()
            save(m,1,requireHost=true)
            link.send(JSONObject().put("pos",size).put("version",m.getString("version")))
        } finally { active.remove(key) }
    }
    private fun connect(action: (Link)->Unit) = transport.connect(host,port,ownerId.ifEmpty { trust.getString("room:"+roomId,null) }) { link ->
        val peer = link.peer()
        verifyPin(ownerId.ifEmpty { null },peer)
        val hello = link.read()
        val id = UUID.fromString(hello.getString("roomId")).toString()
        verifyPin(trust.getString("room:"+id,null),peer)
        require((roomId.isEmpty() || roomId==id) && hello.getString("hostId")==peer && hello.getString("ownerId")==peer)
        supportsMedia=hello.optBoolean("mediaRelay")
        ownerId = peer
        roomId = id
        if(original.isEmpty())original=origins.getString(id+peer,null) ?: peer
        action(link)
    }
    private fun terminate(reason:String,label:String) {
        admitted=false
        move?.close()
        move=null
        phase=reason
        status=label
        search?.stop()
        if(!direct) { journal.finish(); alert("clear") }
        bridges.values.forEach { it.close() }
        bridges.clear()
        dialogs.values.forEach { it.close() }
        dialogs.clear()
        transport.close()
        transfers.shutdownNow()
        inbound.shutdownNow()
        workers.shutdown()
    }
    @Volatile private var ownerEnded=false
    private fun finishRemote() {
        if(stopped || phase=="closed")return
        terminate("closed","Владелец завершил комнату")
        alert("ended")
    }
    private var requested=false
    private fun sync(link: Link) {
        search?.stop()
        search=null
        var synced=false
        var events=false
        idle=0
        while(!stopped) {
            link.send(frame(Op.JOIN).put("attempt",attempt).put("name",name).put("profile",profile).put("events",true).put("roomEnd",!direct))
            val answer=link.read()
            events=answer.optBoolean("events")
            val decision=ask("join",answer)
            admitted=decision.getBoolean("admitted")
            status=decision.getString("status")
            if(decision.optBoolean("stop")) { terminate("rejected",status); return }
            phase=if(admitted)"synchronizing" else "pending"
            if(admitted)status="Синхронизация…"
            if(admitted) {
                if(!direct){
                    val seed=answer.optString("routingOwner",ownerId)
                    require(seed.matches(Regex("[a-f0-9]{64}")))
                    routing=seed
                    previousThrough=answer.optLong("previousThrough").coerceIn(0L,answer.optLong("baseline").coerceAtLeast(0L))
                }
                initializeReads(answer.optLong("baseline").coerceIn(0L,9007199254740991L))
                if(requested && !direct)alert("approved")
                requested=false
                if(!direct && decision.optBoolean("remember")) trust.edit().putString("room:"+roomId,ownerId).apply()
                break
            }
            requested=true
            Thread.sleep(decision.getLong("delay"))
        }
        val responses=if(events)ArrayBlockingQueue<JSONObject>(1) else null
        val redirect=java.util.concurrent.atomic.AtomicReference<JSONObject>()
        if(responses!=null) {
            link.socket.soTimeout=40000
            inbound.execute {
                try {
                    while(!stopped) {
                        val packet=link.read()
                        if(!direct && packet.optString("op")=="MOVE"){
                            redirect.set(packet.getJSONObject("handover"))
                            responses.offer(JSONObject())
                            wake()
                            return@execute
                        }
                        if(!direct && packet.optString("op")=="ROOM_END") {
                            ownerEnded=true
                            responses.offer(JSONObject())
                            wake()
                            return@execute
                        }
                        if(packet.optString("op")=="WAKE") wake()
                        else check(responses.offer(packet))
                    }
                } catch(_:Exception) {
                    responses.offer(JSONObject())
                    wake()
                }
            }
        }
        while(!stopped && !hosting) {
            redirect.get()?.let { follow(it);throw ServerMoved() }
            if(ownerEnded){finishRemote();return}
            check(allowed())
            val batch=ask("batch",JSONObject().put("read",readReceipt()).put("direct",direct).put("directPort",directPort)
                .put("lan",link.socket.localAddress.hostAddress).put("attempt",attempt).put("after",db.cursor(local))
                .put("queue",JSONArray(db.list(local,"seq=0","rowid LIMIT 100"))))
            batch.optJSONObject("file")?.let { transfer(it,true) }
            if(!direct) batch.getJSONObject("request").put("handoverVersion",1)
                .put("handover",move?.response())
            val start=now()
            link.send(batch.getJSONObject("request").put("call",if(direct)nextCall() else null).put("spki",if(!direct&&acceptDM)agreement?.spki else null).put("noDM",!acceptDM).put("webDm",!direct && acceptDM && agreement!=null).put("events",events).put("typing",if((typing[identity.id]?:0L)>now())1 else 0))
            val reply=if(responses==null)link.read() else responses.poll(15,TimeUnit.SECONDS) ?: throw java.net.SocketTimeoutException()
            if(hosting)return
            redirect.get()?.let { follow(it);throw ServerMoved() }
            if(ownerEnded){finishRemote();return}
            if(!reply.has("v"))throw EOFException()
            latency=now()-start
            if(direct)reply.optJSONObject("call")?.let(::receiveCall)
            val result=ask("incoming",reply)
            val writers=reply.optJSONArray("typing")
            if(writers!=null && writers.length()<=49){
                val current=(0 until writers.length()).map { writers.optString(it) }.filter { it!=identity.id && it.length==64 }.toSet()
                typing.keys.filter { it!=identity.id && it !in current }.forEach { typing.remove(it) }
                current.forEach { typing[it]=now()+4500 }
            }
            if(result.optBoolean("stop")) {
                terminate("rejected",result.getString("status"))
                return
            }
            result.optJSONObject("room")?.let {
                if(!direct) {
                    roomDM=it.optBoolean("roomDM",true)
                    roomLimit=it.optLong("fileLimit",LIMIT).coerceIn(0,LIMIT)
                    title=it.getString("title"); rememberTitle()
                }
                directory=it.getJSONArray("members")
                lastRoster=now()
                lastContact=now()
                if(!direct) {
                    dialogs.keys.filter { id -> (0 until directory.length()).none { i -> directory.getJSONObject(i).getString("id")==id } }
                        .forEach(::disconnect)
                    reply.optJSONArray("webChats")?.let { chats ->
                        for(i in 0 until minOf(chats.length(),12)){
                            val id=chats.optString(i)
                            if(!dialogs.containsKey(id) && member(id)?.optBoolean("browser")==true)openDialog(id)
                        }
                    }
                    if(it.optBoolean("wake") && !dialogs.containsKey(ownerId) && member(ownerId)!=null) openDialog(ownerId)
                }
            }
            if(!synced) {
                failures=0
                synced=true
                if(!direct) journal.save(this)
                resumeFiles()
            }
            if(!direct) {restoreDialogs(); result.optJSONArray("tickets")?.let(::acceptTickets)}
            if(!direct)guestStep(reply.optJSONObject("handover"))
            val m=result.optJSONObject("message")
            if(m==null) {
                phase="connected"
                status="В сети"
                if(idle<10)idle++
                pause(if(move!=null)500L else ask("idle",JSONObject().put("rounds",idle).put("events",events)).getLong("delay"))
            } else {
                idle=0
                if(direct) {
                    require(m.getString("sender") in listOf(peerId,identity.id))
                    m.put("name",if(m.getString("sender")==peerId)title else name)
                }
                save(m,result.getLong("row"))
            }
        }
    }
    // Only the Android endpoint holds plaintext. The bridge resumes the ciphertext
    // using the existing immutable file version and byte cursor.
    private fun sealedFile(m:JSONObject,sending:Boolean,channel:SealedChat){
        val key=m.key()
        val path=File(ctx.cacheDir,"wire-"+attempt+"-"+hash(key.toByteArray()))
        val partial=File(path.path+".part")
        val size=wireSize(m.getLong("size"))
        require(size<=LIMIT)
        if(sending&&!path.exists())channel.convert(file(m),path,m,true){allowed()}
        val version=if(sending)path.version() else m.getString("version")
        val group=checkNotNull(parent)
        fun request(op:Op)=frame(op).put("webPeer",peerId).put("attempt",group.attempt)
        group.connect { link ->
            if(sending)link.send(request(Op.PUT).put("message",channel.seal(m).put("size",size).put("version",version)))
            while(allowed() && db.visible(local,key)!=null){
                val saved=partial.length()
                if(!sending)link.send(request(Op.GET).put("key",key).put("version",version).put("pos",saved))
                val reply=link.read()
                val pos=offset(version,reply.getString("version"),reply.getLong("pos"),size)
                progress[key]=minOf(pos,m.getLong("size"))
                if(sending){
                    if(pos==size){path.delete();return@connect}
                    link.output.write(block(path,pos,size))
                    link.output.flush()
                }else{
                    require(pos==saved)
                    receiveBlock(link.input,partial,path,pos,size,version)
                    if(path.exists()){
                        try{channel.convert(path,file(m),m,false){allowed() && db.visible(local,key)!=null}}
                        finally{path.delete()}
                        progress[key]=m.getLong("size")
                        journal.download(peerId,key,false)
                        alert("download",JSONObject().put("file",m.getString("text")))
                        return@connect
                    }
                }
            }
        }
    }
    fun transfer(m: JSONObject, sending: Boolean) {
        val key = m.key()
        if(!active.add(key)) return
        transfers.execute {
            try {
                if(webDialog&&!hosting){
                    sealedFile(m,sending,checkNotNull(sealedChat))
                    error=""
                    return@execute
                }
                val size=m.getLong("size")
                val version=m.getString("version")
                fun request(op:Op)=frame(op).put("attempt",attempt)
                val exchange: (Link)->Unit = { link ->
                    if(sending) link.send(request(Op.PUT).put("message",m))
                    while(allowed()) {
                        if(!db.find(local,key).has("version"))break
                        val saved = part(m).length()
                        if(!sending) link.send(request(Op.GET).put("key",key).put("version",version).put("pos",saved))
                        val reply=link.read()
                        val pos=offset(version,reply.getString("version"),reply.getLong("pos"),size)
                        progress[key]=pos
                        error=""
                        if(sending) {
                            if(pos==size) break
                            link.output.write(block(file(m),pos,size))
                            link.output.flush()
                            sentBytes.addAndGet(minOf(BLOCK.toLong(),size-pos))
                        } else {
                            require(pos==saved)
                            receive(link,m,pos)
                            if(file(m).exists()) { progress[key]=size; journal.download(peerId,key,false); alert("download",JSONObject().put("file",m.getString("text"))); break }
                        }
                    }
                }
                if(direct) peerLink("file",exchange) else connect(exchange)
                if(!sending && !file(m).exists())throw IOException("Transfer interrupted")
            } catch (_: Exception) {
                if(!admitted || stopped || !db.find(local,key).has("version")) return@execute
                error="Передача прервана. Загрузка продолжится с сохранённой позиции."
                if(!sending && !stopped) workers.schedule({
                    if(admitted && allowed() && !reconnecting()) runCatching { download(key) }
                },4,TimeUnit.SECONDS)
                if(sending) { Thread.sleep(3000); wake() }
            } finally { active.remove(key); if(!db.find(local,key).has("version")){file(m).delete();part(m).delete()} }
        }
    }
    fun download(key: String) {
        check(admitted && (!hosting || direct))
        val m=db.find(local,key)
        if(!m.has("version") || file(m).exists()) { journal.download(peerId,key,false); return }
        journal.download(peerId,key,true)
        transfer(m,false)
    }
    fun open(key: String): Pair<File,String> {
        check(admitted)
        val m=db.find(local,key)
        return file(m) to m.getString("text")
    }
    @Volatile private var savedTitle=""
    private fun rememberTitle(){
        if(savedTitle!=title){db.title(local,title);savedTitle=title}
    }
    private fun save(m:JSONObject,seq:Long,requireHost:Boolean=false,own:Boolean=false){
        if(direct && m.has("version"))require(withinLimit(m.getLong("size")))
        // Only the pinned group server may replay historical moderator events.
        val authority=if(!direct && !hosting && seq in 1..previousThrough)m.getString("sender") else ownerId
        val (inserted,removed)=synchronized(moveLock){
            check(!requireHost || hosting)
            check(!own || move?.phase!="switching")
            db.save(local,m,if(own && !hosting)0 else seq,authority,direct,hosting && !direct)
        }
        if(!temporary && inserted!=-1L && !m.optBoolean("deleted") && admitted) {
            if(m.has("change"))alert("changed",JSONObject().put("key",m.getString("target")))
            else if(m.getString("sender")!=identity.id)
                alert("message",JSONObject().put("message",m).put("key",m.key())
                    .put("position",if(hosting)inserted else seq))
        }
        if(hosting)notifyPeers()
        removed?.let { old ->
            if(old.has("version")){
                File(ctx.cacheDir,file(old).name+".jpg").delete()
                file(old).delete()
                part(old).delete()
                progress.remove(old.key())
                journal.download(peerId,old.key(),false)
            }
        }
    }

    fun change(key:String,action:String,text:String,done:(Exception?)->Unit){
        check(admitted && !stopped)
        val original=checkNotNull(db.visible(local,key))
        if(action=="hide"){db.hide(local,key);alert("changed",JSONObject().put("key",key));done(null);return}
        if(webDialog)require(action!="pin" && (action!="delete" || original.getString("sender")==identity.id))
        if(action=="reaction" || action=="pin"){
            require(action=="reaction" || direct || hosting)
            send(text,change=action,target=key,onQueued=done)
            return
        }
        require(action=="delete" || action=="edit")
        require(original.getString("sender")==identity.id || (action=="delete" && (direct || hosting)))
        send(if(action=="delete") "Сообщение удалено" else text,change=action,target=key,onQueued=done)
    }

    fun forward(source:String,key:String,destination:String) {
        check(admitted && !stopped && source!=destination)
        val from=channel(source)
        val original=checkNotNull(db.visible(from.local,key))
        val attachment=if(original.has("version"))from.file(original).also { check(it.isFile) } else null
        workers.execute {
            try {
                val to=if(destination.isEmpty()) this else dialog(destination)
                check(from.admitted && !from.stopped && db.visible(from.local,key)!=null)
                to.send(original.getString("text"),forwarded=original,copy=attachment)
            } catch(_:Exception){error="Не удалось переслать сообщение"}
        }
    }

    fun send(text: String, uri: Uri? = null, replyTo:String="", change:String="",target:String="",
             forwarded:JSONObject?=null,copy:File?=null,voice:Boolean=false,onQueued:((Exception?)->Unit)?=null) {
        check(admitted && !stopped)
        val m=JSONObject().put("messageId",UUID.randomUUID().toString()).put("text",text).put("sentAt",System.currentTimeMillis())
        if(replyTo.isNotEmpty()) m.put("replyTo",replyTo)
        if(change.isNotEmpty()) m.put(if(change=="reaction" || change=="pin") "interaction" else "change",change).put("target",target)
        if(forwarded!=null){
            m.put("forwardedFrom",forwarded.optString("forwardedFrom",forwarded.getString("name")))
            if(forwarded.has("caption"))m.put("caption",forwarded.getString("caption"))
        }
        val executor = if (uri == null && copy==null) workers else transfers
        executor.execute {
            try {
                if(uri!=null || copy!=null) {
                    val resolver=ctx.contentResolver
                    val label=if(uri==null)text else resolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use {
                        if(it.moveToFirst()) it.getString(0) else null
                    } ?: "Файл"
                    val tmp=File.createTempFile("copy",null,ctx.cacheDir)
                    try {
                        (copy?.inputStream() ?: requireNotNull(resolver.openInputStream(requireNotNull(uri)))).use { input ->
                            tmp.outputStream().use { out ->
                                val buf=ByteArray(65536)
                                var total=0L
                                while(true) {
                                    val n=input.read(buf)
                                    if(n<0) break
                                    total+=n
                                    require(total<=fileLimit && (sealedChat==null||wireSize(total)<=LIMIT) && !stopped)
                                    out.write(buf,0,n)
                                }
                            }
                        }
                        m.put("text",label.take(200)).put("size",tmp.length()).put("version",tmp.version())
                        check(tmp.renameTo(file(normalize(m))))
                    } finally { tmp.delete() }
                }
                val message=normalize(m)
                check(admitted && !stopped)
                save(message,if(hosting) 1 else 0,own=true)
                wake()
            } catch (e:Exception) {
                if(uri!=null || copy!=null) {
                    error=if(fileLimit==0L)"Вложения отключены владельцем" else "Не удалось отправить. Лимит вложений: "+fileLimit/1048576+" МиБ."
                } else if(onQueued==null)error="Не удалось сохранить сообщение на устройстве."
                onQueued?.invoke(e)
                return@execute
            } finally { if(voice)copy?.delete() }
            onQueued?.invoke(null)
        }
    }
    fun snapshot(selected:String=""): JSONObject {
        val result=JSONObject().put("fileLimit",fileLimit).put("roomDM",roomDM && acceptDM).put("session",attempt).put("status",status).put("error",error).put("hosting",hosting)
            .put("phase",phase).put("admitted",admitted).put("code",code(identity.id)).put("port",port)
            .put("roomId",roomId).put("ownerId",ownerId).put("title",title).put("hotspot",hotspot.info)
        if(!admitted) return result
        (retiring ?: move)?.let { result.put("handover",it.packet()) }
        result.put("handoverNotice",moveNotice)
        browser?.let { result.put("webPort",it.port).put("webFingerprint",it.identity.certificateHash) }
        val (count,first)=unread()
        result.put("unread",count).put("firstUnread",first).put("read",db.position(local))
        result.put("muted",ctx.getSharedPreferences("alerts",0).getBoolean(local,false))
        result.put("archive",local)
        result.put("deviceId",identity.id).put("ownerName",name).put("members",directory)
            .put("host",host).put("latest",latest())
        if(direct) {
            result.put("peerId",peerId).put("route",route()).put("securityCode",sealedChat?.code ?: if(!webDialog)hash(pair(identity.id,peerId).toByteArray()).take(16).chunked(4).joinToString(" ") else null)
        } else {
            val summaries=JSONObject()
            dialogs.forEach { (id,child) -> summaries.put(id,child.snapshot(selected)) }
            result.put("dialogs",summaries).put("stats",statistics())
        }
        if(selected=="list")result.put("draft",db.draft(local)?.take(100))
        if(selected==peerId) {
            if(direct)result.put("callHistory",db.calls(local))
            result.put("typing",JSONArray(typingIds().filter { it!=identity.id }))
            result.put("pinned",db.pinned(local))
        }
        val limit=if(selected==peerId)100 else 1
        return timeline(result,limit)
    }

    fun timeline(result:JSONObject,limit:Int,before:Long=Long.MAX_VALUE):JSONObject {
        check(admitted && !stopped)
        val rows=db.list(local,"hidden=0 AND rowid < $before","rowid DESC LIMIT "+(limit+1))
        result.put("more",rows.size>limit)
        result.put("messages",JSONArray(rows.take(limit).reversed().map { m ->
            m.put("mine",m.getString("sender")==identity.id).put("key",m.key())
            if(m.has("replyTo")) m.put("quote",db.quote(local,m.getString("replyTo")))
            if(m.has("version")) {
                val saved=file(m)
                m.put("ready",saved.exists()).put("bytes",progress[m.key()] ?: part(m).length())
                    .put("busy",active.contains(m.key()))
                if(saved.isFile) m.put("uri",Uri.fromFile(saved).toString())
            }
            m
        }))
        return result
    }
    // Only explicit owner exit, never a dropped socket. Bound the final flush off the UI thread.
    fun finish() {
        stopped=true
        stopBrowser()
        val links=endSubscribers.toList()
        if(!hosting || links.isEmpty()){close();return}
        val sent=CountDownLatch(links.size)
        links.forEach { link ->
            runCatching { inbound.execute {
                try { runCatching { link.send(JSONObject().put("op","ROOM_END")) } }
                finally { sent.countDown() }
            } }
        }
        Thread {
            try { sent.await(350,TimeUnit.MILLISECONDS) } finally { close() }
        }.start()
    }
    override fun close() {
        stopped=true
        move?.close()
        move=null
        phase="closed"
        stopBrowser()
        search?.stop()
        bridges.values.forEach { it.close() }
        bridges.clear()
        dialogs.values.forEach { it.close() }
        dialogs.clear()
        mediaRelay.close()
        relay?.close()
        inbound.shutdownNow()
        hotspot.stop()
        // Let queued text operations report cancellation to their RN promises.
        wake()
        workers.shutdown()
        transfers.shutdownNow()
        serverTransport?.close()
        transport.close()
        if(sealedChat!=null)ctx.cacheDir.listFiles()?.filter { it.name.startsWith("wire-"+attempt+"-") }?.forEach { it.delete() }
        if(temporary){ db.close();dir.listFiles()?.forEach { it.delete() };dir.delete() }

    }
}
