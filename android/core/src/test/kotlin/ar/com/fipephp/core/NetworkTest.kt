package ar.com.fipephp.core

import ar.com.fipephp.core.data.RemoteSessionRepository
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.*
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.*
import org.junit.Test

class NetworkTest {
    @Test fun headersPublicPathsAndBodyContract() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session(endpoint = endpoint.scope)) }
            ApiClient(endpoint, SessionCoordinator(store, endpoint.scope, clock)).use { client ->
                server.enqueue(MockResponse().setBody(envelope("""{"status":"ready"}""")))
                val result = ApiTransport().execute { client.service.ready() }
                assertIs<ApiResult.Success<*>>(result); assertNull(server.takeRequest().getHeader("Authorization"))
                server.enqueue(MockResponse().setBody(envelope(accountJson())).setHeader("X-Resource-Version", "2"))
                val patched = ApiTransport().execute { client.service.patchAccount("1", "1", CatalogPatch(name = "Nuevo")) }
                assertIs<ApiResult.Success<*>>(patched); val request = server.takeRequest()
                assertEquals("Bearer " + "a".repeat(43), request.getHeader("Authorization"))
                assertEquals("1", request.getHeader("X-Expected-Version")); assertEquals("""{"name":"Nuevo"}""", request.body.readUtf8())
                server.enqueue(MockResponse().setBody(envelope("""{"id":"1"}""")))
                ApiTransport().execute { client.service.deleteMovement("1", "2") }
                assertEquals(0L, server.takeRequest().bodySize)
            }
        }
    }
    @Test fun typedHttpErrorsAndMalformedSuccess() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            ApiClient(endpoint, SessionCoordinator(MemoryStore(), endpoint.scope, clock)).use { client ->
                server.enqueue(MockResponse().setResponseCode(429).setHeader("Retry-After", "90").setBody(errorJson("TOO_MANY_REQUESTS")))
                val error = ApiTransport().execute { client.service.login(LoginRequest("a@example.invalid", "invalid")) }
                assertIs<ApiResult.HttpFailure>(error); assertEquals(90L, error.retryAfter); assertEquals(listOf("Importe inválido."), error.fields["amount"])
                server.enqueue(MockResponse().setBody(envelope(accountJson("123.45"))))
                assertEquals(ApiResult.ProtocolFailure, ApiTransport().execute { client.service.account("1") })
                server.enqueue(MockResponse().setResponseCode(500).setBody("private-html-that-must-not-be-exposed"))
                assertEquals(ApiResult.ProtocolFailure, ApiTransport().execute { client.service.live() })
            }
        }
    }
    @Test fun redirectsAndDisconnectedWritesAreNotRetried() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            ApiClient(endpoint, SessionCoordinator(MemoryStore(), endpoint.scope, clock)).use { client ->
                server.enqueue(MockResponse().setResponseCode(302).setHeader("Location", "https://other.invalid/api/v1/me").setBody(errorJson()))
                assertIs<ApiResult.HttpFailure>(ApiTransport().execute { client.service.me() })
                assertEquals(1, server.requestCount)
                server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
                assertEquals(ApiResult.NetworkFailure, ApiTransport().execute { client.service.createAccount(AccountRequest("Cuenta", AccountType.BANK, Currency.ARS)) })
                assertEquals(2, server.requestCount)
            }
        }
    }
    @Test fun late401CannotEraseAnotherLogin() = runBlocking {
        MockWebServer().use { server ->
            val seen = CountDownLatch(1); val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    seen.countDown(); release.await(5, TimeUnit.SECONDS)
                    return MockResponse().setResponseCode(401).setBody(errorJson())
                }
            }
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session(endpoint = endpoint.scope)) }
            val coordinator = SessionCoordinator(store, endpoint.scope, clock)
            ApiClient(endpoint, coordinator).use { client ->
                val call = async(Dispatchers.IO) { ApiTransport().execute { client.service.me() } }
                assertTrue(seen.await(5, TimeUnit.SECONDS))
                val ticket = coordinator.beginLogin(); coordinator.completeLogin(ticket, session("b".repeat(43), endpoint.scope)); release.countDown()
                assertIs<ApiResult.HttpFailure>(call.await()); assertEquals("b".repeat(43), coordinator.active()?.token)
            }
        }
    }
    @Test fun expiredBindingNeverFallsBackToCurrentToken() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session("b".repeat(43), endpoint.scope)) }
            val coordinator = SessionCoordinator(store, endpoint.scope, clock)
            ApiClient(endpoint, coordinator).use { client ->
                server.enqueue(MockResponse().setResponseCode(401).setBody(errorJson()))
                ApiTransport().execute { client.service.logout(BoundSession(session(endpoint = endpoint.scope, expires = "2020-01-01T00:00:00Z"))) }
                assertNull(server.takeRequest().getHeader("Authorization")); assertEquals("b".repeat(43), coordinator.active()?.token)
            }
        }
    }
    @Test fun lateLoginDoesNotRestoreLoggedOutSession() = runBlocking {
        MockWebServer().use { server ->
            val seen = CountDownLatch(1); val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest): MockResponse { seen.countDown(); release.await(5, TimeUnit.SECONDS); return MockResponse().setBody(loginJson()) } }
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val coordinator = SessionCoordinator(MemoryStore(), endpoint.scope, clock)
            ApiClient(endpoint, coordinator).use { client ->
                val repo = RemoteSessionRepository(client.service, coordinator, ApiTransport())
                val login = async(Dispatchers.IO) { repo.login(Credentials("a@example.invalid", "private")) }
                assertTrue(seen.await(5, TimeUnit.SECONDS)); repo.logout(); release.countDown()
                assertEquals(FailureReason.SUPERSEDED, assertIs<AppResult.Failure>(login.await()).reason); assertNull(coordinator.active())
            }
        }
    }
    @Test fun logoutTargetsItsOriginalTokenAndPreservesNewLogin() = runBlocking {
        MockWebServer().use { server ->
            val seen = CountDownLatch(1); val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = if (request.path == "/api/v1/auth/logout") {
                    assertEquals("Bearer " + "a".repeat(43), request.getHeader("Authorization")); seen.countDown(); release.await(5, TimeUnit.SECONDS)
                    MockResponse().setBody(envelope("""{"revoked":true}"""))
                } else { assertNull(request.getHeader("Authorization")); MockResponse().setBody(loginJson()) }
            }
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session(endpoint = endpoint.scope)) }; val coordinator = SessionCoordinator(store, endpoint.scope, clock)
            ApiClient(endpoint, coordinator).use { client ->
                val repo = RemoteSessionRepository(client.service, coordinator, ApiTransport())
                val logout = async(Dispatchers.IO) { repo.logout() }; assertTrue(seen.await(5, TimeUnit.SECONDS))
                assertIs<AppResult.Success<*>>(repo.login(Credentials("a@example.invalid", "private"))); release.countDown()
                assertIs<AppResult.Success<*>>(logout.await()); assertEquals("b".repeat(43), coordinator.active()?.token)
            }
        }
    }
    @Test fun lateMeSuccessCannotPresentOldUserUnderNewToken() = runBlocking {
        MockWebServer().use { server ->
            val seen = CountDownLatch(1); val release = CountDownLatch(1)
            val user = ApiJson.decodeFromString<Envelope<SessionDto>>(loginJson()).data!!.user
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    seen.countDown(); release.await(5, TimeUnit.SECONDS)
                    return MockResponse().setBody(envelope(ApiJson.encodeToString(UserDto.serializer(), user)))
                }
            }
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session(endpoint = endpoint.scope)) }
            val coordinator = SessionCoordinator(store, endpoint.scope, clock)
            ApiClient(endpoint, coordinator).use { client ->
                val repository = RemoteSessionRepository(client.service, coordinator, ApiTransport())
                val oldRead = async(Dispatchers.IO) { repository.currentUser() }
                assertTrue(seen.await(5, TimeUnit.SECONDS))
                coordinator.completeLogin(coordinator.beginLogin(), session("b".repeat(43), endpoint.scope))
                release.countDown()
                assertEquals(FailureReason.UNAUTHENTICATED, assertIs<AppResult.Failure>(oldRead.await()).reason)
                assertEquals("b".repeat(43), coordinator.active()?.token)
            }
        }
    }

}
