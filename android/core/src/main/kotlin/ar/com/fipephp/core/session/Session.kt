package ar.com.fipephp.core.session

import java.time.Clock
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

@Serializable class StoredSession(val token: String, val expiresAt: String, val endpoint: String) {
    fun validFor(scope: String, clock: Clock): Boolean = endpoint == scope && token.matches(Regex("[A-Za-z0-9_-]{43}")) &&
        runCatching { Instant.parse(expiresAt).isAfter(clock.instant()) }.getOrDefault(false)
    override fun toString() = "StoredSession([redacted])"
}
class BoundSession(val session: StoredSession) { override fun toString() = "BoundSession([redacted])" }
class SessionStorageException : RuntimeException("No se pudo acceder al almacenamiento de sesión.")
interface SessionStore {
    fun read(): StoredSession?
    fun write(session: StoredSession)
    fun clear()
}

/** Un solo coordinador por cliente. Los 401 antiguos no invalidan un login nuevo. */
class SessionCoordinator(private val store: SessionStore, val endpoint: String, private val clock: Clock = Clock.systemUTC()) {
    private var intent = 0L
    private val mutableChanges = MutableStateFlow(0L)
    val changes = mutableChanges.asStateFlow()
    private fun changed() { mutableChanges.value += 1 }
    @Synchronized fun active(): StoredSession? {
        val session = store.read() ?: return null
        if (!session.validFor(endpoint, clock)) { try { store.clear() } finally { changed() }; return null }
        return session
    }
    @Synchronized fun beginLogin(): Long = ++intent
    @Synchronized fun completeLogin(ticket: Long, session: StoredSession): Boolean {
        if (ticket != intent) return false
        require(session.validFor(endpoint, clock))
        store.write(session)
        changed()
        return true
    }
    @Synchronized fun beginLogout(): StoredSession? {
        ++intent
        val previous = active()
        try { store.clear() } finally { changed() }
        return previous
    }
    @Synchronized fun reject(token: String) {
        if (store.read()?.token == token) { try { store.clear() } finally { changed() } }
    }
    fun validBinding(session: StoredSession) = session.validFor(endpoint, clock)
}
