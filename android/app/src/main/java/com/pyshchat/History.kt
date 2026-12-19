package com.pyshchat

import android.content.Context
import android.database.sqlite.SQLiteOpenHelper
import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject

fun JSONObject.key() = messageKey(getString("sender"), getString("messageId"))
class History(context: Context) : SQLiteOpenHelper(context, "chat.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE chat(room TEXT, k TEXT, data TEXT, seq INTEGER, UNIQUE(room,k))")
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) = Unit
    @Synchronized fun save(room: String, m: JSONObject, seq: Long) {
        val db = writableDatabase
        db.execSQL("INSERT OR IGNORE INTO chat VALUES(?,?,?,?)", arrayOf<Any>(room,m.key(),m.toString(),seq))
        if (seq > 0) db.execSQL("UPDATE chat SET seq=?,data=? WHERE room=? AND k=? AND seq=0",
            arrayOf<Any>(seq,m.toString(),room,m.key()))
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
