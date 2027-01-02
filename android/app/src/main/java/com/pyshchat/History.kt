package com.pyshchat

import android.content.Context
import android.database.sqlite.SQLiteOpenHelper
import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject

fun JSONObject.key() = messageKey(getString("sender"), getString("messageId"))
class History(context: Context, temporary:Boolean=false) : SQLiteOpenHelper(context, if(temporary)null else "chat.db", null, 7) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE chat(room TEXT, k TEXT, data TEXT, seq INTEGER, hidden INTEGER DEFAULT 0, target TEXT, UNIQUE(room,k))")
        createSessionTable(db)
        createReads(db)
        db.createArchive()
        createExtras(db)
        createCalls(db)
    }
    private fun createReads(db:SQLiteDatabase) {
        db.execSQL("CREATE TABLE reads(room TEXT PRIMARY KEY, position INTEGER NOT NULL, baseline INTEGER NOT NULL)")
    }
    // Host cursors are SQLite rowids; client cursors are the corresponding server sequence.
    // A history baseline suppresses old alerts without claiming a read receipt.
    fun initialize(room:String, hosting:Boolean, baseline:Long=0) {
        val previous=if(hosting) latest(room) else cursor(room)
        writableDatabase.execSQL("INSERT OR IGNORE INTO reads(room,position,baseline) VALUES(?,0,?)",arrayOf<Any>(room,maxOf(previous,baseline)))
    }
    fun position(room:String)=android.database.DatabaseUtils.longForQuery(readableDatabase,
        "SELECT coalesce(max(position),0) FROM reads WHERE room=?", arrayOf(room))
    fun advance(room:String,position:Long) {
        writableDatabase.execSQL("UPDATE reads SET position=max(position,?) WHERE room=?",arrayOf<Any>(position,room))
    }
    fun unread(room:String,hosting:Boolean,self:String):Pair<Int,Long> {
        val column=if(hosting)"rowid" else "seq"
        return readableDatabase.rawQuery(
            "SELECT count(*),min($column) FROM chat WHERE room=? AND $column>(SELECT max(position,baseline) FROM reads WHERE room=?) AND hidden=0 AND k NOT LIKE ?",
            arrayOf(room,room,self+":%")).use { it.moveToFirst(); it.getInt(0) to it.getLong(1) }
    }
    private fun createSessionTable(db:SQLiteDatabase) {
        db.execSQL("CREATE INDEX chat_pending ON chat(room,seq)")
        db.execSQL("CREATE TABLE session_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)")
    }
    fun session():JSONObject? = readableDatabase.rawQuery("SELECT data FROM session_state WHERE id=1",null).use {
        if(it.moveToFirst()) JSONObject(it.getString(0)) else null
    }
    fun checkpoint(data:JSONObject) {
        writableDatabase.execSQL("INSERT OR REPLACE INTO session_state(id,data) VALUES(1,?)",arrayOf(data.toString()))
    }
    fun clearSession() { writableDatabase.delete("session_state",null,null) }
    fun queued(room:String)=android.database.DatabaseUtils.longForQuery(readableDatabase,
        "SELECT count(*) FROM chat WHERE room=? AND seq=0",arrayOf(room))
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        if(old<4)createReads(db)
        if(old<3)createSessionTable(db)
        if(old<2){
            db.execSQL("ALTER TABLE chat ADD COLUMN hidden INTEGER DEFAULT 0")
            db.execSQL("ALTER TABLE chat ADD COLUMN target TEXT")
        }
        if(old<5)db.createArchive()
        if(old<6)createExtras(db)
        if(old<7)createCalls(db)
    }
    private fun createCalls(db:SQLiteDatabase) {
        db.execSQL("CREATE TABLE calls(room TEXT, id TEXT, data TEXT, PRIMARY KEY(room,id))")
    }
    fun logCall(room:String,event:JSONObject) {
        writableDatabase.execSQL("INSERT OR REPLACE INTO calls(room,id,data) VALUES(?,?,?)",arrayOf(room,event.getString("id"),event.toString()))
    }
    fun calls(room:String)=org.json.JSONArray().apply {
        readableDatabase.rawQuery("SELECT data FROM calls WHERE room=? ORDER BY rowid DESC LIMIT 100",arrayOf(room)).use {
            while(it.moveToNext())put(JSONObject(it.getString(0)))
        }
    }
    private fun createExtras(db:SQLiteDatabase) {
        db.execSQL("CREATE TABLE extras(room TEXT PRIMARY KEY, draft TEXT, pinned TEXT)")
    }
    fun draft(room:String)=readableDatabase.rawQuery("SELECT draft FROM extras WHERE room=?",arrayOf(room)).use {
        if(it.moveToFirst())it.getString(0) else null
    }
    fun draft(room:String,value:String) {
        require(value.length<=3000)
        writableDatabase.execSQL("INSERT OR IGNORE INTO extras(room) VALUES(?)",arrayOf(room))
        writableDatabase.execSQL("UPDATE extras SET draft=? WHERE room=?",arrayOf(value,room))
    }
    fun pinned(room:String):JSONObject? = readableDatabase.rawQuery(
        "SELECT c.rowid,c.k,c.data FROM extras e JOIN chat c ON c.room=e.room AND c.k=e.pinned WHERE e.room=? AND c.hidden=0",arrayOf(room)
    ).use {
        if(!it.moveToFirst())return null
        val m=JSONObject(it.getString(2))
        JSONObject().put("row",it.getLong(0)).put("key",it.getString(1))
            .put("text",m.optString("caption",m.getString("text")).take(160))
    }

    fun title(room:String,title:String) {
        writableDatabase.execSQL("INSERT OR REPLACE INTO titles(room,title) VALUES(?,?)",arrayOf(room,title))
    }

    // Preserve sequence numbers and deduplication on rejoin. No network delete event.
    @Synchronized fun eraseLocal(room:String) {
        val db=writableDatabase
        db.beginTransaction()
        try {
            check(queued(room)==0L)
            db.rawQuery("SELECT k FROM chat WHERE room=?",arrayOf(room)).use {
                while(it.moveToNext()){
                    val key=it.getString(0)
                    val marker=JSONObject().put("sender",key.substringBefore(':')).put("messageId",key.substringAfter(':'))
                        .put("name","Участник").put("text","Сообщение удалено").put("deleted",true)
                    db.execSQL("UPDATE chat SET data=?,hidden=1,target=NULL WHERE room=? AND k=?",arrayOf(marker.toString(),room,key))
                }
            }
            db.delete("archive","room=?",arrayOf(room))
            db.delete("calls","room=?",arrayOf(room))
            db.delete("extras","room=?",arrayOf(room))
            db.delete("titles","room=?",arrayOf(room))
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
    }

    // Keep rowids stable: peers use them as cursors. Only the timeline filters hidden rows.
    fun hide(room:String,key:String) {
        writableDatabase.execSQL("UPDATE chat SET hidden=1 WHERE room=? AND k=?",arrayOf(room,key))
    }
    // The row is a local timeline cursor, never part of a message on the wire.
    fun quote(room:String,key:String):JSONObject? = readableDatabase.rawQuery(
        "SELECT rowid,data FROM chat WHERE room=? AND k=? AND hidden=0",arrayOf(room,key)
    ).use {
        if(!it.moveToFirst()) return@use null
        val original=JSONObject(it.getString(1))
        JSONObject().put("row",it.getLong(0)).put("name",original.getString("name"))
            .put("text",original.optString("caption",original.getString("text")).take(160))
    }

    fun visible(room:String,key:String):JSONObject? = readableDatabase.rawQuery(
        "SELECT data FROM chat WHERE room=? AND k=? AND hidden=0",arrayOf(room,key)
    ).use { if(it.moveToFirst()) JSONObject(it.getString(0)) else null }

    private fun erased(m:JSONObject)=JSONObject().put("sender",m.getString("sender"))
        .put("name",m.getString("name")).put("messageId",m.getString("messageId"))
        .put("text","Сообщение удалено").put("deleted",true)

    // Legacy group hosts used rowid as the network cursor. After a move the
    // same SQLite row can have a different rowid on every device.
    fun migrateHost(room:String) {
        writableDatabase.execSQL("UPDATE chat SET seq=rowid WHERE room=?",arrayOf(room))
    }
    fun inventory(room:String, visit:(JSONObject)->Unit={}):JSONObject {
        val md=java.security.MessageDigest.getInstance("SHA-256")
        var bytes=0L
        readableDatabase.rawQuery("SELECT seq,k,data FROM chat WHERE room=? AND seq>0 ORDER BY seq",arrayOf(room)).use {
            while(it.moveToNext()){
                val m=JSONObject(it.getString(2))
                md.update((it.getLong(0).toString()+":"+it.getString(1)+":"+m.optBoolean("deleted")+":"+m.optString("version")+"\n").toByteArray())
                if(m.has("version")){
                    bytes+=m.getLong("size")
                    visit(m)
                }
            }
        }
        return JSONObject().put("inventory",digest(md.digest())).put("bytes",bytes)
    }
    // Atomically append an event and project it onto its original. Echoes only acknowledge:
    // replaying an older edit must not overwrite a newer change or resurrect a deletion.
    @Synchronized fun save(room:String,m:JSONObject,seq:Long,owner:String,direct:Boolean,groupHost:Boolean):Pair<Long,JSONObject?> {
        val db=writableDatabase
        db.beginTransaction()
        try {
            val key=m.key()
            val target=if(m.has("change") || m.has("interaction"))m.getString("target") else null
            val hidden=if(target!=null || m.optBoolean("deleted"))1 else 0
            val sequence=if(groupHost)cursor(room)+1 else seq
            val inserted=db.compileStatement("INSERT OR IGNORE INTO chat(room,k,data,seq,hidden,target) VALUES(?,?,?,?,?,?)").use {
                it.bindString(1,room)
                it.bindString(2,key)
                it.bindString(3,m.toString())
                it.bindLong(4,sequence)
                it.bindLong(5,hidden.toLong())
                if(target==null)it.bindNull(6) else it.bindString(6,target)
                it.executeInsert()
            }
            // Pins are ordered by the hosting peer, including simultaneous direct-chat pins.
            val pin=m.optString("interaction")=="pin"
            val newPin=pin && seq>0 && (inserted!=-1L || db.rawQuery(
                "SELECT 1 FROM chat WHERE room=? AND k=? AND seq=0",arrayOf(room,key)
            ).use { it.moveToFirst() })
            if(newPin) {
                require(direct || m.getString("sender")==owner)
                db.execSQL("INSERT OR IGNORE INTO extras(room) VALUES(?)",arrayOf(room))
                if(m.getString("text")=="on")
                    db.execSQL("UPDATE extras SET pinned=? WHERE room=?",arrayOf(target!!,room))
                else db.execSQL("UPDATE extras SET pinned=NULL WHERE room=? AND pinned=?",arrayOf(room,target!!))
            }
            if(inserted!=-1L && hidden==0)db.indexMessage(room,m)
            var removed:JSONObject?=null
            if(inserted==-1L && seq>0){
                db.execSQL("UPDATE chat SET seq=? WHERE room=? AND k=? AND seq=0",arrayOf<Any>(seq,room,key))
            } else if(inserted!=-1L && target!=null && m.optString("interaction")!="pin"){
                val sender=m.getString("sender")
                val reaction=m.optString("interaction")=="reaction"
                val deleting=m.optString("change")=="delete"
                require(reaction || target.startsWith(sender+":") || (deleting && (direct || sender==owner)))
                val original=db.rawQuery("SELECT data FROM chat WHERE room=? AND k=? AND target IS NULL",arrayOf(room,target)).use {
                    if(it.moveToFirst()) JSONObject(it.getString(0)) else null
                }
                if(original!=null && !original.optBoolean("deleted")){
                    if(reaction){
                        val values=original.optJSONObject("reactions") ?: JSONObject()
                        if(m.getString("text")=="none")values.remove(sender) else values.put(sender,m.getString("text"))
                        original.put("reactions",values)
                        db.execSQL("UPDATE chat SET data=? WHERE room=? AND k=?",arrayOf(original.toString(),room,target))
                    }else if(deleting){
                        removed=original
                        db.delete("archive","room=? AND k=?",arrayOf(room,target))
                        db.execSQL("UPDATE chat SET hidden=1,data=? WHERE room=? AND k=?",arrayOf(erased(original).toString(),room,target))
                        // Redact old edits too, including ones still queued for transmission.
                        val edits=db.rawQuery("SELECT data FROM chat WHERE room=? AND target=? AND k<>?",arrayOf(room,target,key)).use {
                            buildList { while(it.moveToNext()) add(JSONObject(it.getString(0))) }
                        }
                        for(edit in edits)db.execSQL("UPDATE chat SET data=? WHERE room=? AND k=?",arrayOf(erased(edit).toString(),room,edit.key()))
                    }else{
                        original.put(if(original.has("version")) "caption" else "text",m.getString("text")).put("edited",true)
                        db.indexMessage(room,original)
                        db.execSQL("UPDATE chat SET data=? WHERE room=? AND k=?",arrayOf(original.toString(),room,target))
                    }
                }
            }
            db.setTransactionSuccessful()
            return (if(groupHost && inserted!=-1L)sequence else inserted) to removed
        } finally { db.endTransaction() }
    }
    fun list(room: String, condition: String = "1", order: String = "rowid DESC LIMIT 100"): List<JSONObject> =
        readableDatabase.rawQuery("SELECT data,seq,rowid FROM chat WHERE room=? AND $condition ORDER BY $order", arrayOf(room)).use {
            buildList {
                while(it.moveToNext()) add(JSONObject(it.getString(0)).put("seq",it.getLong(1)).put("row",it.getLong(2)))
            }
        }
    fun latest(room: String) = readableDatabase.rawQuery("SELECT MAX(rowid) FROM chat WHERE room=?",arrayOf(room)).use {
        it.moveToFirst()
        it.getLong(0)
    }
    fun cursor(room: String) = readableDatabase.rawQuery("SELECT MAX(seq) FROM chat WHERE room=?", arrayOf(room)).use {
        it.moveToFirst()
        it.getLong(0)
    }
    fun find(room: String, key: String) = readableDatabase.rawQuery("SELECT data FROM chat WHERE room=? AND k=?",arrayOf(room,key)).use {
        require(it.moveToFirst())
        JSONObject(it.getString(0))
    }
}
