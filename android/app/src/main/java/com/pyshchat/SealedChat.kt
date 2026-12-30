package com.pyshchat

import android.util.Base64
import java.io.DataInputStream
import java.io.File
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPair
import java.security.KeyStore
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.KeyGenerator
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

private fun encode(bytes:ByteArray)=Base64.encodeToString(bytes,Base64.NO_WRAP)
private fun decode(text:String)=Base64.decode(text,Base64.NO_WRAP)
private fun hmac(key:ByteArray,bytes:ByteArray)=Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key,"HmacSHA256"));doFinal(bytes)
}

// Ephemeral agreement only; the persistent TLS signing key never leaves Android Keystore.
class WebAgreement(attempt:String,journal:SessionJournal) {
    // Restore only the current session after Android kills the process. The journal
    // stores a public key and a wrapped private key, never the Keystore wrapping key.
    private val pair:KeyPair
    init {
        val alias="pysh-web-wrap-v1"
        val store=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val wrapping=store.getKey(alias,null) ?: KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
        val saved=journal.webKeys()
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        if(saved==null){
            pair=KeyPairGenerator.getInstance("EC").apply {initialize(ECGenParameterSpec("secp256r1"))}.generateKeyPair()
            cipher.init(Cipher.ENCRYPT_MODE,wrapping)
            cipher.updateAAD(attempt.toByteArray()+pair.public.encoded)
            val wrapped=cipher.iv+cipher.doFinal(pair.private.encoded)
            journal.webKeys(JSONObject().put("public",encode(pair.public.encoded)).put("wrapped",encode(wrapped)))
        }else{
            val pub=decode(saved.getString("public"))
            val wrapped=decode(saved.getString("wrapped"))
            cipher.init(Cipher.DECRYPT_MODE,wrapping,GCMParameterSpec(128,wrapped.copyOfRange(0,12)))
            cipher.updateAAD(attempt.toByteArray()+pub)
            val factory=KeyFactory.getInstance("EC")
            pair=KeyPair(factory.generatePublic(X509EncodedKeySpec(pub)),
                factory.generatePrivate(PKCS8EncodedKeySpec(cipher.doFinal(wrapped,12,wrapped.size-12))))
        }
    }
    val spki=encode(pair.public.encoded)
    fun agree(self:String,peer:String,remote:String):SealedChat{
        val pub=KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(decode(remote)))
        require(encode(pub.encoded)==remote)
        val secret=KeyAgreement.getInstance("ECDH").run {
            init(pair.private);doPhase(pub,true);generateSecret()
        }
        val context="PyshChat-1|"+listOf(self+":"+spki,peer+":"+remote).sorted().joinToString("|")
        val salt=java.security.MessageDigest.getInstance("SHA-256").digest(context.toByteArray())
        // RFC 5869, one 32-byte output block. Same transcript as Web Crypto.
        val key=hmac(hmac(salt,secret),"messages".toByteArray()+byteArrayOf(1))
        secret.fill(0)
        return SealedChat(key,digest(salt).take(16).chunked(4).joinToString(" "))
    }
}
fun wireSize(size:Long)=size+28*((size+BLOCK-1)/BLOCK)
fun plainSize(size:Long)=size-28*((size+BLOCK+27)/(BLOCK+28))
fun envelope(value:String):String {
    require(value.length in 40..28000 && value.all { it in 'a'..'z'||it in 'A'..'Z'||it in '0'..'9'||it in "+/=" })
    return value
}
class SealedChat(key:ByteArray,val code:String){
    private val aes=SecretKeySpec(key,"AES")
    private val random=SecureRandom()
    fun sealCall(signal:JSONObject,sender:String)=JSONObject().put("box",encode(crypt(signal.toString().toByteArray(),"call:"+sender,true)))
    fun openCall(signal:JSONObject,sender:String)=JSONObject(String(crypt(decode(signal.getString("box")),"call:"+sender,false),Charsets.UTF_8))
    private fun crypt(bytes:ByteArray,aad:String,encrypt:Boolean):ByteArray {
        val iv=if(encrypt)ByteArray(12).also(random::nextBytes) else bytes.copyOfRange(0,12)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(if(encrypt)Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE,aes,GCMParameterSpec(128,iv))
        cipher.updateAAD(aad.toByteArray())
        return if(encrypt)iv+cipher.doFinal(bytes) else cipher.doFinal(bytes,12,bytes.size-12)
    }
    fun seal(m:JSONObject):JSONObject {
        val content=JSONObject(m.toString()).apply { remove("version");remove("seq");remove("row") }
        val box=encode(crypt(content.toString().toByteArray(),"msg:"+m.key(),true))
        return JSONObject().put("messageId",m.getString("messageId")).put("text","sealed").put("box",box)
    }
    fun open(m:JSONObject):JSONObject{
        val value=JSONObject(String(crypt(decode(envelope(m.getString("text"))),"msg:"+m.key(),false),Charsets.UTF_8))
        require(value.getString("messageId")==m.getString("messageId"))
        if(m.has("version")){
            require(wireSize(value.getLong("size"))==m.getLong("size"))
            value.put("version",m.getString("version"))
        }else require(!value.has("size")&&!value.has("version"))
        if(value.has("change"))require(value.getString("target").startsWith(m.getString("sender")+":"))
        require(value.optString("interaction")!="pin")
        for(field in listOf("row","sender","name"))value.put(field,m.get(field))
        return value
    }
    fun convert(source:File,dest:File,m:JSONObject,encrypt:Boolean,active:()->Boolean){
        val size=m.getLong("size")
        require(size in 1..LIMIT && source.length()==(if(encrypt)size else wireSize(size)))
        val tmp=File.createTempFile("sealed-",null,dest.parentFile)
        try{
            DataInputStream(source.inputStream()).use { input ->
                tmp.outputStream().use { out ->
                    var left=size
                    var index=0
                    while(left>0){
                        check(active())
                        val n=minOf(BLOCK.toLong(),left).toInt()
                        val bytes=ByteArray(n+if(encrypt)0 else 28)
                        input.readFully(bytes)
                        out.write(crypt(bytes,"file:"+m.key()+":"+size+":"+index,encrypt))
                        left-=n
                        index++
                    }
                }
            }
            check(active() && tmp.renameTo(dest))
        }finally{tmp.delete()}
    }
}
