package ar.com.fipephp

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import ar.com.fipephp.core.session.StoredSession
import ar.com.fipephp.data.AndroidSessionKey
import ar.com.fipephp.data.EncryptedSessionStore
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class EncryptedSessionStoreTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val scope = "https://example.invalid/api/v1/"
    @Before fun reset() { EncryptedSessionStore(context, scope).clear(); AndroidSessionKey().invalidate() }
    @After fun clear() { EncryptedSessionStore(context, scope).clear(); AndroidSessionKey().invalidate() }
    @Test fun restoresWithoutPlaintextAndKeyCannotBeExported() {
        val token = "a".repeat(43); val store = EncryptedSessionStore(context, scope)
        store.write(StoredSession(token, "2040-01-01T00:00:00Z", scope))
        val blob = context.getSharedPreferences("fipephp_session_v1", Context.MODE_PRIVATE).getString("payload", "")!!
        assertFalse(blob.contains(token)); assertFalse(blob.contains("expiresAt"))
        assertEquals(token, EncryptedSessionStore(context, scope).read()?.token)
        assertNull(AndroidSessionKey().key().encoded)
    }
    @Test fun corruptedBlobRequiresNewLogin() {
        EncryptedSessionStore(context, scope).write(StoredSession("a".repeat(43), "2040-01-01T00:00:00Z", scope))
        val prefs = context.getSharedPreferences("fipephp_session_v1", Context.MODE_PRIVATE)
        val bytes = java.util.Base64.getDecoder().decode(prefs.getString("payload", "")); bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
        prefs.edit().putString("payload", java.util.Base64.getEncoder().encodeToString(bytes)).commit()
        assertNull(EncryptedSessionStore(context, scope).read()); assertFalse(prefs.contains("payload"))
    }
    @Test fun changedEndpointOrDeletedKeyCannotRestoreToken() {
        val record = StoredSession("a".repeat(43), "2040-01-01T00:00:00Z", scope)
        EncryptedSessionStore(context, scope).write(record)
        assertNull(EncryptedSessionStore(context, "https://other.invalid/api/v1/").read())
        EncryptedSessionStore(context, scope).write(record); AndroidSessionKey().invalidate()
        assertNull(EncryptedSessionStore(context, scope).read())
    }
}
