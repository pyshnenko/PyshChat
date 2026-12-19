package com.pyshchat

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import org.json.*
import java.io.*
import java.util.UUID
import java.util.concurrent.*

class Room(val policy: (JSONObject)->JSONObject, val ctx: Context, val identity: Identity, val db: History, val name: String,
           val title: String, val host: String = "", var port: Int = 48573,
           @Volatile var roomId: String = "", @Volatile var ownerId: String = "") : Closeable {
    val hosting = host.isEmpty()
    val hotspot = Hotspot(ctx)
    private val transport = Transport(identity,ctx)
    private val workers = Executors.newScheduledThreadPool(2)
    private val transfers = Executors.newScheduledThreadPool(2)
    private val trust = ctx.getSharedPreferences("trust",0)
    private val attempt = UUID.randomUUID().toString()
    private fun ask(kind:String, data:JSONObject) = policy(JSONObject().put("kind",kind)
        .put("session",attempt).put("data",data))
    private fun normalize(m: JSONObject) = ask("local",JSONObject().put("message",m)
        .put("sender",identity.id).put("name",name))
    private val progress = ConcurrentHashMap<String,Long>()
    private val active = ConcurrentHashMap.newKeySet<String>()
    private val dir = File(ctx.filesDir,"attachments").apply { mkdirs() }
    @Volatile var status = "Подключение"
    @Volatile var error = ""
    @Volatile var admitted = false
    @Volatile private var stopped = false
    private val local get() = (if (hosting) "server:" else "client:") + ownerId + roomId
    private fun code(peer: String) = hash((roomId+ownerId+peer).toByteArray()).take(10)
    fun start() {
        if (hosting) {
            roomId = UUID.randomUUID().toString()
            ownerId = identity.id
            port = transport.listen(::serve)
            admitted = true
            status = "Комната открыта"
        } else workers.execute {
            while (!stopped) {
                try { connect(::sync); break }
                catch (e:Exception) {
                    if(stopped) break
                    val changed = generateSequence<Throwable>(e) { it.cause }.any { it.message=="Ключ сервера изменился" }
                    val decision=ask("retry",JSONObject().put("changed",changed))
                    status=decision.getString("status")
                    if(decision.optBoolean("stop")) { admitted=false; break }
                    Thread.sleep(decision.getLong("delay"))
                }
            }
        }
    }
    private fun authorize(peer:String, req:JSONObject) = ask("server",JSONObject()
        .put("peer",peer).put("request",req).put("code",code(peer))
        .put("remember",trust.contains("guest:"+peer)))
    private fun serve(link: Link) {
        val peer = link.peer()
        link.send(JSONObject().put("roomId",roomId).put("hostId",identity.id).put("ownerId",ownerId))
        while(!stopped) {
            val raw=link.read()
            val req=authorize(peer,raw)
            when(Op.valueOf(req.getString("op"))) {
                Op.JOIN -> link.send(req.getJSONObject("reply"))
                Op.SYNC -> {
                    req.optJSONObject("message")?.let { db.save(local,it,1) }
                    val after=req.getLong("after")
                    val next=db.list(local,"rowid > $after","rowid LIMIT 1").firstOrNull()
                    link.send(JSONObject().put("message",next))
                }
                Op.GET -> {
                    val m=db.find(local,req.getString("key"))
                    val pos=offset(m.getString("version"),req.getString("version"),req.getLong("pos"),m.getLong("size"))
                    link.send(JSONObject().put("version",m.getString("version")).put("pos",pos),block(file(m),pos,m.getLong("size")))
                }
                Op.PUT -> upload(link,req.getJSONObject("message")) { authorize(peer,raw) }
            }
        }
    }
    private fun file(m: JSONObject) = File(dir,hash((local+m.key()+m.getString("version")).toByteArray()))
    private fun part(m: JSONObject) = File(file(m).path+".part")
    private fun block(f: File, pos: Long, size: Long) = RandomAccessFile(f,"r").use {
        it.seek(pos)
        ByteArray(minOf(BLOCK.toLong(),size-pos).toInt()).also(it::readFully)
    }
    private fun receive(link: Link,m: JSONObject,pos: Long) {
        val size = m.getLong("size")
        receiveBlock(link.input,part(m),file(m),pos,size,m.getString("version"))
    }
    private fun upload(link: Link,m: JSONObject,authorize: ()->Unit) {
        val key = m.key()
        require(active.add(key))
        try {
            val size = m.getLong("size")
            while(!file(m).exists()) {
                authorize()
                val pos = part(m).length()
                link.send(JSONObject().put("pos",pos).put("version",m.getString("version")))
                receive(link,m,pos)
            }
            authorize()
            db.save(local,m,1)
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
        ownerId = peer
        roomId = id
        action(link)
    }
    private fun sync(link: Link) {
        while(!stopped) {
            link.send(frame(Op.JOIN).put("attempt",attempt).put("name",name))
            val decision=ask("join",link.read())
            admitted=decision.getBoolean("admitted")
            status=decision.getString("status")
            if(decision.optBoolean("stop")) return
            if(admitted) {
                if(decision.optBoolean("remember")) trust.edit().putString("room:"+roomId,ownerId).apply()
                break
            }
            Thread.sleep(decision.getLong("delay"))
        }
        while(!stopped) {
            val batch=ask("batch",JSONObject().put("attempt",attempt).put("after",db.cursor(local))
                .put("queue",JSONArray(db.list(local,"seq=0","rowid LIMIT 100"))))
            batch.optJSONObject("file")?.let { transfer(it,true) }
            link.send(batch.getJSONObject("request"))
            val result=ask("incoming",link.read())
            val m=result.optJSONObject("message")
            if(m==null) Thread.sleep(result.getLong("delay"))
            else db.save(local,m,result.getLong("row"))
        }
    }
    fun transfer(m: JSONObject, sending: Boolean) {
        val key = m.key()
        if(!active.add(key)) return
        transfers.execute {
            try {
                val size=m.getLong("size")
                val version=m.getString("version")
                connect { link ->
                    if(sending) link.send(frame(Op.PUT).put("attempt",attempt).put("message",m))
                    while(!stopped) {
                        val saved = part(m).length()
                        if(!sending) link.send(frame(Op.GET).put("attempt",attempt).put("key",key).put("version",version).put("pos",saved))
                        val reply=link.read()
                        val pos=offset(version,reply.getString("version"),reply.getLong("pos"),size)
                        progress[key]=pos
                        error=""
                        if(sending) {
                            if(pos==size) break
                            link.output.write(block(file(m),pos,size))
                            link.output.flush()
                        } else {
                            require(pos==saved)
                            receive(link,m,pos)
                            if(file(m).exists()) { progress[key]=size; break }
                        }
                    }
                }
            } catch (_: Exception) {
                error="Передача прервана. Загрузка продолжится с сохранённой позиции."
                if(!sending && !stopped) workers.schedule({ if(admitted && !stopped) transfer(m,false) },4,TimeUnit.SECONDS)
                if(sending) Thread.sleep(3000)
            } finally { active.remove(key) }
        }
    }
    fun download(key: String) {
        check(admitted && !hosting)
        val m=db.find(local,key)
        if(!file(m).exists()) transfer(m,false)
    }
    fun open(key: String): Pair<File,String> {
        check(admitted)
        val m=db.find(local,key)
        return file(m) to m.getString("text")
    }
    fun send(text: String, uri: Uri? = null) {
        check(admitted)
        val m=JSONObject().put("messageId",UUID.randomUUID().toString()).put("text",text)
        val executor = if (uri == null) workers else transfers
        executor.execute {
            try {
                if(uri!=null) {
                    val resolver=ctx.contentResolver
                    val label=resolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use {
                        if(it.moveToFirst()) it.getString(0) else null
                    } ?: "Файл"
                    val tmp=File.createTempFile("copy",null,ctx.cacheDir)
                    try {
                        resolver.openInputStream(uri)!!.use { input ->
                            tmp.outputStream().use { out ->
                                val buf=ByteArray(65536)
                                var total=0L
                                while(true) {
                                    val n=input.read(buf)
                                    if(n<0) break
                                    total+=n
                                    require(total<=LIMIT && !stopped)
                                    out.write(buf,0,n)
                                }
                            }
                        }
                        m.put("text",label.take(200)).put("size",tmp.length()).put("version",tmp.version())
                        check(tmp.renameTo(file(normalize(m))))
                    } finally { tmp.delete() }
                }
                db.save(local,normalize(m),if(hosting) 1 else 0)
            } catch (_: Exception) { error="Не удалось отправить. Допустимый размер: от 1 байта до 2 ГиБ." }
        }
    }
    fun snapshot(): JSONObject {
        val result=JSONObject().put("session",attempt).put("status",status).put("error",error).put("hosting",hosting)
            .put("admitted",admitted).put("code",code(identity.id)).put("port",port)
            .put("roomId",roomId).put("ownerId",ownerId).put("title",title).put("hotspot",hotspot.info)
        if(!admitted) return result
        result.put("messages",JSONArray(db.list(local).reversed().map { m ->
            m.put("mine",m.getString("sender")==identity.id).put("key",m.key())
            if(m.has("version")) m.put("ready",file(m).exists()).put("bytes",progress[m.key()] ?: part(m).length())
                .put("busy",active.contains(m.key()))
            m
        }))
        return result
    }
    override fun close() {
        stopped=true
        hotspot.stop()
        workers.shutdownNow()
        transfers.shutdownNow()
        transport.close()

    }
}
