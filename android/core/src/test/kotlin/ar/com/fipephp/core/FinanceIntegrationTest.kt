package ar.com.fipephp.core

import ar.com.fipephp.core.data.*
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.presentation.*
import ar.com.fipephp.core.session.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlin.test.*
import org.junit.Assume.assumeTrue
import org.junit.Test

class FinanceIntegrationTest {
    private fun <T> unwrap(result: ApiResult<T>): T {
        assertTrue(result is ApiResult.Success); return result.value
    }
    private fun <T> domain(result: AppResult<T>): T {
        assertTrue(result is AppResult.Success); return result.value
    }
    @Test fun dashboardAndHistoryReadRealPhpBalancesAndArchivedReferences() = runBlocking {
        val base = System.getenv("FIPEPHP_TEST_BASE_URL")
        assumeTrue("Requiere runner desechable --android-tests", base != null)
        require(System.getenv("AUTH_TEST_MODE") == "1" && base!!.matches(Regex("http://127\\.0\\.0\\.1:[0-9]+/api/v1/")))
        val prefix = System.getenv("FIPEPHP_TEST_PREFIX")
        require(prefix != null && prefix.matches(Regex("auth_[a-f0-9]{32}_")))
        val endpoint = ApiEndpoint(base, true)
        val sessions = SessionCoordinator(MemoryStore(), endpoint.scope)
        ApiClient(endpoint, sessions).use { client ->
            val transport = ApiTransport(); val api = client.service
            val auth = RemoteSessionRepository(api, sessions, transport)
            val reader = RemoteFinanceRepository(api, sessions, transport)
            val email = prefix + "android_finance@example.invalid"; val password = "solo-pruebas-Android-2026"
            val user = domain(auth.register(Registration("Lectura Android", email, password)))
            domain(auth.login(Credentials(email, password)))
            val filter = FinanceFilter(java.time.LocalDate.parse("2026-11-01"), java.time.LocalDate.parse("2026-11-30"), MoneyCurrency.ARS)
            assertFalse(domain(reader.summary(filter)).hasAccounts)
            val bank = unwrap(transport.execute { api.createAccount(AccountRequest("Banco", AccountType.BANK, Currency.ARS)) })
            val wallet = unwrap(transport.execute { api.createAccount(AccountRequest("Efectivo", AccountType.CASH, Currency.ARS)) })
            val usd = unwrap(transport.execute { api.createAccount(AccountRequest("Dólares", AccountType.BANK, Currency.USD)) })
            val salary = unwrap(transport.execute { api.createCategory(CategoryRequest("Trabajo", CategoryKind.INCOME)) })
            val food = unwrap(transport.execute { api.createCategory(CategoryRequest("Comida", CategoryKind.EXPENSE)) })
            suspend fun create(request: MovementRequest) = unwrap(transport.execute { api.createMovement(UUID.randomUUID().toString(), request) })
            create(MovementRequest(MovementKind.INCOME, bank.id, Currency.ARS, "99999999999999999.99", "2026-11-01", categoryId = salary.id))
            repeat(20) { create(MovementRequest(MovementKind.INCOME, bank.id, Currency.ARS, "0.01", "2026-11-02", categoryId = salary.id)) }
            create(MovementRequest(MovementKind.EXPENSE, bank.id, Currency.ARS, "0.05", "2026-11-03", categoryId = food.id, description = "Compra\n🌿"))
            create(MovementRequest(MovementKind.TRANSFER, bank.id, Currency.ARS, "0.10", "2026-11-04", destinationAccountId = wallet.id))
            create(MovementRequest(MovementKind.INCOME, usd.id, Currency.USD, "20.00", "2026-11-05", categoryId = salary.id))
            unwrap(transport.execute { api.archiveAccount(bank.id, bank.version) })
            unwrap(transport.execute { api.archiveCategory(food.id, food.version) })
            val scope = CoroutineScope(coroutineContext + SupervisorJob())
            try {
                val controller = FinanceController(reader, scope, Clock.fixed(Instant.parse("2026-11-15T12:00:00Z"), ZoneOffset.UTC))
                suspend fun loaded(page: Int = 1): FinanceState = withTimeout(20000) {
                    controller.state.first { !it.loading && it.entries?.page == page && it.failure == null }
                }
                controller.activate(user)
                val first = loaded()
                assertEquals("100000000000000000.14", first.summary!!.closing)
                assertEquals("100000000000000000.19", first.summary.income)
                assertEquals("0.05", first.summary.expense)
                assertEquals(23L, first.entries!!.total); assertEquals(20, first.entries.items.size)
                assertTrue(first.catalog!!.accounts.single { it.id == bank.id }.archived)
                assertTrue(first.catalog.categories.single { it.id == food.id }.archived)
                controller.tab(FinanceTab.ENTRIES); controller.next()
                assertEquals(3, loaded(2).entries!!.items.size)
                controller.apply("2026-11-01", "2026-11-30", MoneyCurrency.USD, null, null, null)
                val dollars = loaded(); assertEquals("20.00", dollars.summary!!.closing); assertEquals(1L, dollars.entries!!.total)
                controller.apply("2026-11-01", "2026-11-30", MoneyCurrency.ARS, EntryKind.TRANSFER, wallet.id, null)
                val transfers = loaded()
                assertEquals(1L, transfers.entries!!.total); assertEquals(wallet.id, transfers.entries.items.single().destinationAccountId)
                assertEquals("100000000000000000.14", transfers.summary!!.closing, "Los filtros de historial no alteran el resumen global")
                controller.apply("2026-11-01", "2026-11-30", MoneyCurrency.ARS, EntryKind.EXPENSE, bank.id, food.id)
                assertEquals("Compra\n🌿", loaded().entries!!.items.single().description)
                domain(auth.logout()); controller.suspendSession(forget = true)
                assertEquals(FinanceState(), controller.state.value)
                assertEquals(FailureReason.UNAUTHENTICATED, assertIs<AppResult.Failure>(reader.summary(filter)).reason)
            } finally { scope.cancel() }
        }
    }
}
