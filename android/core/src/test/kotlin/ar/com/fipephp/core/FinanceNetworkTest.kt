package ar.com.fipephp.core

import ar.com.fipephp.core.data.RemoteFinanceRepository
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.*
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.*
import kotlin.test.*
import org.junit.Test

private val readFilter = FinanceFilter(LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), MoneyCurrency.ARS)
private fun paged(data: String, page: Int, size: Int, total: Int) = """{"data":$data,"error":null,"meta":{"request_id":"test","page":$page,"per_page":$size,"total":$total}}"""
private fun summaryJson(currency: String = "ARS", closing: String = "1.00") = envelope("""{"from":"2026-11-01","to":"2026-11-30","currencies":[{"currency":"$currency","opening_balance":"0.00","income":"1.00","expense":"0.00","net":"1.00","closing_balance":"$closing","categories":[]}]}""")
class FinanceNetworkTest {
    @Test fun archivedCatalogReadsEveryPageAndPreservesLargeIds() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val store = MemoryStore().apply { write(session(endpoint = endpoint.scope)) }
            ApiClient(endpoint, SessionCoordinator(store, endpoint.scope, clock)).use { client ->
                val first = (1..100).joinToString(",") { accountJson(id = "\"$it\"").replace("\"archived\":false", "\"archived\":true") }
                server.enqueue(MockResponse().setBody(paged("[$first]", 1, 100, 101)))
                server.enqueue(MockResponse().setBody(paged("[${accountJson()}]", 2, 100, 101)))
                server.enqueue(MockResponse().setBody(paged("[]", 1, 100, 0)))
                val result = RemoteFinanceRepository(client.service, SessionCoordinator(store, endpoint.scope, clock), ApiTransport()).catalog()
                assertIs<AppResult.Success<FinanceCatalog>>(result); assertEquals(101, result.value.accounts.size)
                assertTrue(result.value.accounts.first().archived); assertEquals("9223372036854775807", result.value.accounts.last().id)
                assertEquals("all", server.takeRequest().requestUrl!!.queryParameter("archived"))
                assertEquals("2", server.takeRequest().requestUrl!!.queryParameter("page"))
                assertEquals("all", server.takeRequest().requestUrl!!.queryParameter("archived"))
            }
        }
    }
    @Test fun incompleteCatalogMetadataFailsInsteadOfLoopingOrDroppingReferences() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val sessions = SessionCoordinator(MemoryStore().apply { write(session(endpoint = endpoint.scope)) }, endpoint.scope, clock)
            ApiClient(endpoint, sessions).use { client ->
                server.enqueue(MockResponse().setBody(paged("[]", 1, 100, 101)))
                val result = RemoteFinanceRepository(client.service, sessions, ApiTransport()).catalog()
                assertEquals(FailureReason.PROTOCOL, assertIs<AppResult.Failure>(result).reason)
                assertEquals(1, server.requestCount)
            }
        }
    }
    @Test fun summaryAllowsNoAccountsButRejectsWrongCurrencyAndArithmetic() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val sessions = SessionCoordinator(MemoryStore().apply { write(session(endpoint = endpoint.scope)) }, endpoint.scope, clock)
            ApiClient(endpoint, sessions).use { client ->
                val repository = RemoteFinanceRepository(client.service, sessions, ApiTransport())
                server.enqueue(MockResponse().setBody(envelope("""{"from":"2026-11-01","to":"2026-11-30","currencies":[]}""")))
                assertFalse(assertIs<AppResult.Success<BalanceSummary>>(repository.summary(readFilter)).value.hasAccounts)
                server.enqueue(MockResponse().setBody(summaryJson("USD")))
                assertEquals(FailureReason.PROTOCOL, assertIs<AppResult.Failure>(repository.summary(readFilter)).reason)
                server.enqueue(MockResponse().setBody(summaryJson(closing = "999.99")))
                assertEquals(FailureReason.PROTOCOL, assertIs<AppResult.Failure>(repository.summary(readFilter)).reason)
            }
        }
    }
    @Test fun filtersAndPaginationAreSentAsExactQueriesAndSummaryIgnoresHistoryFilters() = runBlocking {
        MockWebServer().use { server ->
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val sessions = SessionCoordinator(MemoryStore().apply { write(session(endpoint = endpoint.scope)) }, endpoint.scope, clock)
            ApiClient(endpoint, sessions).use { client ->
                val repository = RemoteFinanceRepository(client.service, sessions, ApiTransport())
                server.enqueue(MockResponse().setBody(paged("[]", 2, 20, 0)))
                val filter = readFilter.copy(kind = EntryKind.TRANSFER, accountId = "9223372036854775807", categoryId = "2")
                assertIs<AppResult.Success<EntryPage>>(repository.entries(filter, 2))
                val query = server.takeRequest().requestUrl!!
                assertEquals("2", query.queryParameter("page")); assertEquals("20", query.queryParameter("per_page"))
                assertEquals("transfer", query.queryParameter("kind")); assertEquals("9223372036854775807", query.queryParameter("account_id"))
                assertEquals("2", query.queryParameter("category_id")); assertEquals("ARS", query.queryParameter("currency"))
                server.enqueue(MockResponse().setBody(summaryJson()))
                assertIs<AppResult.Success<BalanceSummary>>(repository.summary(filter))
                assertEquals(setOf("from", "to", "currency"), server.takeRequest().requestUrl!!.queryParameterNames)
            }
        }
    }
    @Test fun lateFinancialResponseCannotBePresentedUnderANewSession() = runBlocking {
        MockWebServer().use { server ->
            val seen = CountDownLatch(1); val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest): MockResponse {
                assertEquals("Bearer " + "a".repeat(43), request.getHeader("Authorization"))
                seen.countDown(); release.await(5, TimeUnit.SECONDS); return MockResponse().setBody(summaryJson())
            } }
            val endpoint = ApiEndpoint(server.url("/api/v1/").toString(), true)
            val sessions = SessionCoordinator(MemoryStore().apply { write(session(endpoint = endpoint.scope)) }, endpoint.scope, clock)
            ApiClient(endpoint, sessions).use { client ->
                val result = async(Dispatchers.IO) { RemoteFinanceRepository(client.service, sessions, ApiTransport()).summary(readFilter) }
                assertTrue(seen.await(5, TimeUnit.SECONDS))
                sessions.completeLogin(sessions.beginLogin(), session("b".repeat(43), endpoint.scope)); release.countDown()
                assertEquals(FailureReason.UNAUTHENTICATED, assertIs<AppResult.Failure>(result.await()).reason)
                assertEquals("b".repeat(43), sessions.active()?.token)
            }
        }
    }
}
