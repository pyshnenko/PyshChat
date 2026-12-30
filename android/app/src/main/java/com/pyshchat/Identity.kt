package com.pyshchat

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.*
import java.security.cert.X509Certificate
import java.net.Socket
import javax.net.ssl.*

class Identity(private val web:Boolean=false) : X509ExtendedKeyManager(), X509TrustManager {
    private val alias = if(web) "pysh-web-v1" else "pysh-tls-v2"
    private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    init {
        if (!store.containsAlias(alias)) {
            KeyPairGenerator.getInstance("EC", "AndroidKeyStore").apply {
                initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                    // Conscrypt signs the already hashed TLS transcript via NONEwithECDSA.
                    .setCertificateSubject(javax.security.auth.x500.X500Principal("CN=Pysh Chat"))
                    .setDigests(KeyProperties.DIGEST_NONE, "SHA-256", "SHA-384", "SHA-512").build())
                generateKeyPair()
            }
        }
    }
    override fun getPrivateKey(name: String) = store.getKey(alias, null) as PrivateKey
    override fun getCertificateChain(name: String) = arrayOf(store.getCertificate(alias) as X509Certificate)
    override fun getClientAliases(t: String?, i: Array<out Principal>?) = arrayOf(alias)
    override fun getServerAliases(t: String?, i: Array<out Principal>?) = arrayOf(alias)
    override fun chooseClientAlias(t: Array<out String>?, i: Array<out Principal>?, s: Socket?) = alias
    override fun chooseServerAlias(t: String?, i: Array<out Principal>?, s: Socket?) = if (t?.startsWith("EC") == true) alias else null
    override fun chooseEngineServerAlias(t: String?, i: Array<out Principal>?, engine: SSLEngine?) = chooseServerAlias(t,i,null)
    override fun chooseEngineClientAlias(t: Array<out String>?, i: Array<out Principal>?, engine: SSLEngine?) = alias
    override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
    override fun checkClientTrusted(chain: Array<out X509Certificate>, type: String) {
        require(chain.size == 1 && chain[0].publicKey.algorithm == "EC")
        chain[0].verify(chain[0].publicKey)
    }
    override fun checkServerTrusted(chain: Array<out X509Certificate>, type: String) = checkClientTrusted(chain, type)
    val certificateHash by lazy { hash(getCertificateChain(alias)[0].encoded) }
    val id = hash(getCertificateChain(alias)[0].publicKey.encoded)
    fun client(pin: String?): SSLContext {
        if (pin == null) return tls
        val manager = object : X509TrustManager by this {
            override fun checkServerTrusted(chain: Array<out X509Certificate>, type: String) {
                this@Identity.checkServerTrusted(chain,type)
                if (pin != hash(chain[0].publicKey.encoded))
                    throw java.security.cert.CertificateException("Ключ сервера изменился")
            }
        }
        return SSLContext.getInstance("TLS").apply { init(arrayOf(this@Identity),arrayOf(manager),null) }
    }
    val tls = SSLContext.getInstance("TLS").apply { init(arrayOf(this@Identity), arrayOf(this@Identity), null) }
}
