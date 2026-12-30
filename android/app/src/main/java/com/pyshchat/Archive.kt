package com.pyshchat

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

// The index is local only. Neither file paths nor search data go on the wire.
fun attachmentName(room:String,m:JSONObject)=hash((room+m.key()+m.getString("version")).toByteArray())

private val links=Regex("https?://[^\\s<>]+", RegexOption.IGNORE_CASE)
private val media=setOf("jpg","jpeg","png","webp","gif","bmp","heic","heif","avif","mp4","mov","m4v","mkv","webm","3gp","avi")

fun SQLiteDatabase.indexMessage(room:String,m:JSONObject) {
    val file=m.has("version")
    val name=m.getString("text")
    val body=(name+"\n"+m.optString("caption")).lowercase()
    val kind=when {
        !file -> "text"
        name.substringAfterLast('.',"").lowercase() in media -> "media"
        else -> "docs"
    }
    execSQL("INSERT OR REPLACE INTO archive(room,k,body,kind,links,path) VALUES(?,?,?,?,?,?)",
        arrayOf<Any?>(room,m.key(),body,kind,if(links.containsMatchIn(body))1 else 0,if(file)attachmentName(room,m) else null))
}

fun SQLiteDatabase.createArchive() {
    execSQL("CREATE TABLE titles(room TEXT PRIMARY KEY,title TEXT NOT NULL)")
    execSQL("CREATE TABLE archive(room TEXT,k TEXT,body TEXT,kind TEXT,links INTEGER,path TEXT,PRIMARY KEY(room,k))")
    execSQL("CREATE INDEX archive_kind ON archive(room,kind)")
    execSQL("CREATE INDEX chat_timeline ON chat(room,hidden)")
    rawQuery("SELECT room,data FROM chat WHERE target IS NULL",null).use {
        while(it.moveToNext()) {
            val m=JSONObject(it.getString(1))
            if(!m.optBoolean("deleted"))indexMessage(it.getString(0),m)
        }
    }
}

class Archive(private val app:Context, private val history:History, private val self:String) {
    private val db get()=history.writableDatabase
    private val prefs=app.getSharedPreferences("storage",0)
    private val dir=File(app.filesDir,"attachments")
    private fun file(path:String)=File(dir,path.also { require(it.matches(Regex("[a-f0-9]{64}"))) })
    private fun parts(path:String)=listOf(file(path),File(dir,"$path.part"),File(app.cacheDir,"$path.jpg"))

    fun open(room:String,key:String):Pair<File,String> {
        val m=checkNotNull(history.visible(room,key))
        val f=file(attachmentName(room,m))
        check(f.isFile)
        return f to m.getString("text")
    }

    fun page(p:JSONObject):JSONObject {
        val room=p.getString("archive")
        val kind=p.optString("kind","all")
        val filter=when(kind) {
            "media","docs" -> " AND a.kind='$kind'"
            "links" -> " AND a.links=1"
            "all" -> ""
            else -> error("Unknown filter")
        }
        val needle=p.optString("query").trim().take(200).lowercase()
        val scope=if(room.isEmpty())"" else "c.room=? AND "
        val args=listOfNotNull(room.takeIf { it.isNotEmpty() },p.optLong("before",Long.MAX_VALUE).toString(),needle).toTypedArray()
        val rows=JSONArray()
        val sql="SELECT c.rowid,c.seq,c.data,a.path,c.room FROM chat c JOIN archive a ON a.room=c.room AND a.k=c.k "+
            "WHERE "+scope+"c.hidden=0 AND c.rowid<? AND instr(a.body,?)>0"+filter+" ORDER BY c.rowid DESC LIMIT 51"
        db.rawQuery(sql,args).use { cursor ->
            while(rows.length()<50 && cursor.moveToNext()) {
                val source=cursor.getString(4)
                val m=JSONObject(cursor.getString(2))
                m.put("row",cursor.getLong(0)).put("seq",cursor.getLong(1)).put("key",m.key())
                    .put("mine",m.getString("sender")==self).put("archive",source)
                if(!cursor.isNull(3)) {
                    val path=cursor.getString(3)
                    val f=file(path)
                    m.put("ready",f.isFile).put("bytes",parts(path).sumOf { it.length() })
                    if(f.isFile)m.put("uri",Uri.fromFile(f).toString())
                }
                if(m.has("replyTo"))history.visible(source,m.getString("replyTo"))?.let {
                    m.put("quote",JSONObject().put("name",it.getString("name")).put("text",it.optString("caption",it.getString("text")).take(160)))
                }
                rows.put(m)
            }
            return JSONObject().put("messages",rows).put("more",cursor.count>50)
        }
    }

    fun overview():JSONObject {
        val chats=linkedMapOf<String,JSONObject>()
        val sql="SELECT c.room,t.title,sum(c.hidden=0) FROM chat c "+
            "JOIN archive a ON c.room=a.room AND c.k=a.k LEFT JOIN titles t ON t.room=c.room GROUP BY c.room ORDER BY max(c.rowid) DESC"
        db.rawQuery(sql,null).use {
            while(it.moveToNext()) {
                val room=it.getString(0)
                val direct=room.startsWith("dm:")
                val fallback=if(direct)"Личный чат" else "Комната"
                val last=history.list(room,"hidden=0","rowid DESC LIMIT 1").firstOrNull()
                val peer=if(direct && it.isNull(1))db.rawQuery(
                    "SELECT data FROM chat WHERE room=? AND hidden=0 AND k NOT LIKE ? ORDER BY rowid DESC LIMIT 1",
                    arrayOf(room,self+":%")).use { c -> if(c.moveToFirst())JSONObject(c.getString(0)) else null }
                    else null
                chats[room]=JSONObject().put("archive",room).put("direct",direct)
                    .put("title",it.getString(1) ?: peer?.optString("name") ?: "$fallback · "+room.takeLast(6))
                    .put("count",it.getLong(2)).put("pending",history.queued(room)>0)
                    .put("preview",last?.optString("caption",last.optString("text"))?.take(100))
                    .put("sentAt",last?.optLong("sentAt")).put("media",0).put("docs",0)
            }
        }
        db.rawQuery("SELECT room,kind,path FROM archive WHERE path IS NOT NULL",null).use {
            while(it.moveToNext()) {
                val chat=chats[it.getString(0)] ?: continue
                val kind=it.getString(1)
                chat.put(kind,chat.getLong(kind)+parts(it.getString(2)).sumOf { f -> f.length() })
            }
        }
        val database=app.getDatabasePath("chat.db")
        val databaseBytes=listOf("","-wal","-shm","-journal").sumOf { File(database.path+it).length() }
        return JSONObject().put("chats",JSONArray(chats.values)).put("database",databaseBytes)
            .put("days",prefs.getInt("days",0)).put("recoverable",history.session()!=null)
    }

    fun retention(days:Int) {
        require(days in listOf(0,1,7,30,90))
        prefs.edit().putInt("days",days).apply()
    }
    fun expire() {
        val days=prefs.getInt("days",0)
        if(days!=0 && history.session()==null)clean(JSONObject(),System.currentTimeMillis()-days*86400000L)
    }

    // Called only outside sessions, serialized with session creation by Bridge.
    fun clean(p:JSONObject,cutoff:Long?=null) {
        check(history.session()==null)
        val room=p.optString("archive")
        val key=p.optString("key")
        val erase=p.optBoolean("erase")
        require(room.isNotEmpty() || (!erase && key.isEmpty()))
        if(erase)check(history.queued(room)==0L)
        val category=p.optString("category")
        require(category in listOf("","photo","video","docs"))
        val sql="SELECT a.path,a.kind,c.data FROM archive a JOIN chat c ON c.room=a.room AND c.k=a.k "+
            "WHERE a.path IS NOT NULL AND c.seq>0 AND (?='' OR a.room=?) AND (?='' OR a.k=?)"
        db.rawQuery(sql,arrayOf(room,room,key,key)).use {
            while(it.moveToNext()) {
                if(category.isNotEmpty()){
                    val ext=JSONObject(it.getString(2)).getString("text").substringAfterLast('.',"").lowercase()
                    val type=when {
                        it.getString(1)=="docs" -> "docs"
                        ext in setOf("mp4","mov","m4v","mkv","webm","3gp","avi") -> "video"
                        else -> "photo"
                    }
                    if(type!=category)continue
                }
                val files=parts(it.getString(0))
                if(!eligibleForCleanup(files.take(2),cutoff))continue
                files.forEach { f -> if(f.exists())check(f.delete()) }
            }
        }
        if(erase)history.eraseLocal(room)
    }
}
