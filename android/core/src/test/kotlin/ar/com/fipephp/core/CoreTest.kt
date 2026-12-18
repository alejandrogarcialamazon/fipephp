package ar.com.fipephp.core

import ar.com.fipephp.core.domain.ExactMoney
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.test.*
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import org.junit.Test

internal class MemoryStore : SessionStore {
    private var value: StoredSession? = null
    @Synchronized override fun read() = value
    @Synchronized override fun write(session: StoredSession) { value = session }
    @Synchronized override fun clear() { value = null }
}
internal val clock: Clock = Clock.fixed(Instant.parse("2026-12-18T12:00:00Z"), ZoneOffset.UTC)
internal fun session(token: String = "a".repeat(43), endpoint: String = "https://example.invalid/api/v1/", expires: String = "2040-01-01T00:00:00Z") = StoredSession(token, expires, endpoint)
internal fun accountJson(balance: String = "\"199999999999999999.98\"", id: String = "\"9223372036854775807\"") = """{"id":$id,"version":"1","name":"Banco","type":"bank","currency":"ARS","balance":$balance,"archived":false,"created_at":"2026-12-18T12:00:00.000000Z","updated_at":"2026-12-18T12:00:00.000000Z"}"""
internal fun envelope(data: String) = """{"data":$data,"error":null,"meta":{"request_id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}"""
internal fun errorJson(code: String = "UNAUTHENTICATED") = """{"data":null,"error":{"code":"$code","message":"Revisá los campos.","fields":{"amount":["Importe inválido."]}},"meta":{"request_id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}"""
internal fun loginJson(token: String = "b".repeat(43)) = envelope("""{"token":"$token","token_type":"Bearer","expires_at":"2040-01-01T00:00:00.000000Z","user":{"id":"1","name":"Álex","email":"test@example.invalid","timezone":"America/Argentina/Buenos_Aires","created_at":"2026-12-18T12:00:00.000000Z","updated_at":"2026-12-18T12:00:00.000000Z"}}""")

class CoreTest {
    @Test fun exactMoneyPreservesLargeValues() {
        assertEquals("199999999999999999.98", ExactMoney.add("99999999999999999.99", "99999999999999999.99"))
        assertEquals("-0.01", ExactMoney.subtract("0.01", "0.02"))
        assertFailsWith<IllegalArgumentException> { ExactMoney.parse("1.001") }
    }
    @Test fun jsonRequiresStringsForMoneyAndIds() {
        val value = ApiJson.decodeFromString<AccountDto>(accountJson())
        assertEquals("9223372036854775807", value.id)
        assertEquals("199999999999999999.98", value.balance)
        assertFailsWith<SerializationException> { ApiJson.decodeFromString<AccountDto>(accountJson("199999999999999999.98")) }
        assertFailsWith<SerializationException> { ApiJson.decodeFromString<AccountDto>(accountJson(id = "9223372036854775807")) }
    }
    @Test fun invalidMoneyIdAndDatesAreRejected() {
        for (id in listOf("0", "01", "-1", "9223372036854775808")) assertFailsWith<SerializationException> { ApiJson.decodeFromString<IdResultDto>("""{"id":"$id"}""") }
        for (amount in listOf("0.00", "1.001", "100000000000000000.00", "1e2")) assertFailsWith<SerializationException> { ApiJson.encodeToString(BudgetRequest("1", Currency.ARS, "2026-12", amount)) }
        assertFailsWith<SerializationException> { ApiJson.encodeToString(BudgetRequest("1", Currency.ARS, "1900-02", "1.00").copy(month = "2026-13")) }
        assertFailsWith<SerializationException> { ApiJson.encodeToString(MovementRequest(MovementKind.INCOME, "1", Currency.ARS, "1.00", "1900-02-29", categoryId = "2")) }
    }
    @Test fun patchesOmitAbsentFieldsButPreserveEmptyTextAndFalse() {
        assertEquals("""{"description":""}""", ApiJson.encodeToString(MovementPatch(description = "")))
        assertEquals("""{"archived":false}""", ApiJson.encodeToString(CatalogPatch(archived = false)))
        val body = ApiJson.encodeToString(MovementRequest(MovementKind.TRANSFER, "1", Currency.ARS, "12.34", "2026-12-18", destinationAccountId = "2"))
        assertTrue(body.contains("\"destination_account_id\":\"2\""))
        assertFalse(body.contains("category_id"))
        assertFalse(body.contains("description"))
    }
    @Test fun envelopeRequiresBothDataAndError() {
        assertFailsWith<SerializationException> { ApiJson.decodeFromString<Envelope<HealthDto>>("""{"data":{"status":"ok"},"meta":{"request_id":"x"}}""") }
    }
    @Test fun secretsAreRedacted() {
        val token = "c".repeat(43)
        assertFalse(LoginRequest("a@example.invalid", "private-password").toString().contains("private-password"))
        assertFalse(RegisterRequest("Álex", "a@example.invalid", "private-password").toString().contains("private-password"))
        assertFalse(ApiJson.decodeFromString<Envelope<SessionDto>>(loginJson(token)).toString().contains(token))
        assertFalse(BoundSession(session(token)).toString().contains(token))
    }
    @Test fun endpointIsHttpsByDefaultAndRejectsCredentialsOrWrongPaths() {
        ApiEndpoint("https://example.invalid/api/v1/")
        ApiEndpoint("http://10.0.2.2:8080/api/v1/", true)
        for (url in listOf("http://example.invalid/api/v1/", "https://user:password@example.invalid/api/v1/", "https://example.invalid/api/v1/?token=x", "https://example.invalid/")) assertFailsWith<IllegalArgumentException> { ApiEndpoint(url, true) }
        assertFailsWith<IllegalArgumentException> { ApiEndpoint("http://127.0.0.1/api/v1/") }
        val endpoint = ApiEndpoint("https://example.invalid/api/v1/")
        assertFailsWith<IllegalArgumentException> { ApiClient(endpoint, SessionCoordinator(MemoryStore(), "https://other.invalid/api/v1/", clock)) }
    }
    @Test fun expiryScopeAndTokenAreCheckedBeforeUse() {
        val store = MemoryStore(); val coordinator = SessionCoordinator(store, "https://example.invalid/api/v1/", clock)
        for (value in listOf(session(expires = "2026-12-18T11:59:59Z"), session(endpoint = "https://other.invalid/api/v1/"), session(token = "bad"))) {
            store.write(value); assertNull(coordinator.active()); assertNull(store.read())
        }
    }
    @Test fun logoutSupersedesAnEarlierLogin() {
        val store = MemoryStore(); val coordinator = SessionCoordinator(store, "https://example.invalid/api/v1/", clock)
        val ticket = coordinator.beginLogin(); coordinator.beginLogout()
        assertFalse(coordinator.completeLogin(ticket, session())); assertNull(coordinator.active())
    }
    @Test fun staleUnauthorizedDoesNotClearNewSession() {
        val store = MemoryStore(); val coordinator = SessionCoordinator(store, "https://example.invalid/api/v1/", clock)
        store.write(session()); val ticket = coordinator.beginLogin(); coordinator.reject("a".repeat(43))
        assertTrue(coordinator.completeLogin(ticket, session("b".repeat(43))))
        coordinator.reject("a".repeat(43)); assertEquals("b".repeat(43), coordinator.active()?.token)
    }
    private class Keys : SessionKeyProvider {
        private var value = generate()
        private fun generate() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        override fun key(): SecretKey = value
        override fun invalidate() { value = generate() }
    }
    @Test fun cipherUsesRandomIvAndRestoresAcrossInstances() {
        val keys = Keys(); val first = SessionCipher(keys, "https://example.invalid/api/v1/")
        val plaintext = ApiJson.encodeToString(session())
        val encrypted = first.encrypt(plaintext)
        assertNotEquals(encrypted, first.encrypt(plaintext))
        assertFalse(encrypted.contains("a".repeat(43)))
        assertEquals(plaintext, SessionCipher(keys, "https://example.invalid/api/v1/").decrypt(encrypted))
    }
    @Test fun cipherRejectsTamperingDifferentEndpointAndInvalidatedKey() {
        val keys = Keys(); val cipher = SessionCipher(keys, "https://example.invalid/api/v1/"); val encrypted = cipher.encrypt("private")
        val bytes = java.util.Base64.getDecoder().decode(encrypted); bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
        assertFails { cipher.decrypt(java.util.Base64.getEncoder().encodeToString(bytes)) }
        assertFails { SessionCipher(keys, "https://other.invalid/api/v1/").decrypt(encrypted) }
        keys.invalidate(); assertFails { cipher.decrypt(encrypted) }
        assertFails { cipher.decrypt("invalid") }
    }
}
