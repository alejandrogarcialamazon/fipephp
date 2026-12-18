package ar.com.fipephp.data

import android.annotation.SuppressLint
import android.content.Context
import ar.com.fipephp.core.network.ApiJson
import ar.com.fipephp.core.session.SessionCipher
import ar.com.fipephp.core.session.SessionStorageException
import ar.com.fipephp.core.session.SessionStore
import ar.com.fipephp.core.session.StoredSession
import kotlinx.serialization.encodeToString

// commit síncrono permite detectar fallos de persistencia; KTX edit devuelve Unit.
@SuppressLint("ApplySharedPref", "UseKtx")
class EncryptedSessionStore(context: Context, endpoint: String) : SessionStore {
    private val preferences = context.applicationContext.getSharedPreferences("fipephp_session_v1", Context.MODE_PRIVATE)
    private val cipher = SessionCipher(AndroidSessionKey(), endpoint)
    private var loaded = false
    private var cached: StoredSession? = null

    @Synchronized override fun read(): StoredSession? {
        if (loaded) return cached
        loaded = true
        try {
            val blob = preferences.getString("payload", null) ?: return null
            cached = ApiJson.decodeFromString<StoredSession>(cipher.decrypt(blob))
        } catch (_: Exception) {
            cached = null
            erase()
        }
        return cached
    }
    @Synchronized override fun write(session: StoredSession) {
        loaded = true; cached = null
        try {
            val blob = cipher.encrypt(ApiJson.encodeToString(session))
            if (!preferences.edit().clear().putString("payload", blob).commit()) throw SessionStorageException()
            cached = session
        } catch (_: Exception) {
            // Sin fallback en claro ni resurrección de un blob antiguo tras fallo de disco.
            runCatching { cipher.invalidate() }
            preferences.edit().clear().commit()
            throw SessionStorageException()
        }
    }
    @Synchronized override fun clear() {
        loaded = true; cached = null
        erase()
    }
    private fun erase() {
        if (!preferences.edit().clear().commit()) {
            runCatching { cipher.invalidate() }
            throw SessionStorageException()
        }
    }
}
