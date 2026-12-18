package ar.com.fipephp.core

import ar.com.fipephp.core.data.RemoteSessionRepository
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.SessionCoordinator
import java.util.UUID
import kotlin.test.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout
import ar.com.fipephp.core.presentation.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Solo la base desechable del runner Python. Sin credenciales/datos de usuarios reales. */
class BackendIntegrationTest {
    private fun <T> value(result: ApiResult<T>): T {
        assertTrue(result is ApiResult.Success, "La API no devolvió éxito: $result")
        return result.value
    }
    private fun <T> domainValue(result: AppResult<T>): T {
        assertTrue(result is AppResult.Success, "La sesión no devolvió éxito: $result")
        return result.value
    }
    @Test fun phpContractAcrossAllOperations() = runBlocking {
        val base = System.getenv("FIPEPHP_TEST_BASE_URL")
        assumeTrue("Requiere el runner desechable --android-tests", base != null)
        require(System.getenv("AUTH_TEST_MODE") == "1" && base!!.matches(Regex("http://127\\.0\\.0\\.1:[0-9]+/api/v1/")))
        val prefix = System.getenv("FIPEPHP_TEST_PREFIX")
        require(prefix != null && prefix.matches(Regex("auth_[a-f0-9]{32}_")))
        val endpoint = ApiEndpoint(base, true); val store = MemoryStore(); val sessions = SessionCoordinator(store, endpoint.scope)
        ApiClient(endpoint, sessions).use { client ->
            val api = client.service; val transport = ApiTransport(); val auth = RemoteSessionRepository(api, sessions, transport)
            assertEquals("ok", value(transport.execute { api.live() }).status)
            assertEquals("ready", value(transport.execute { api.ready() }).status)
            val email = prefix + "android@example.invalid"; val password = "contraseña-kotlin-2026"
            val user = domainValue(auth.register(Registration("Álex Android", email, password)))
            assertNull(store.read(), "Registrar no debe iniciar sesión")
            assertEquals(user.id, domainValue(auth.login(Credentials(email, password))).id)
            assertEquals(user.id, domainValue(auth.currentUser()).id)
            assertEquals(listOf(Currency.ARS, Currency.USD), value(transport.execute { api.currencies() }).map { it.code })
            val bank = value(transport.execute { api.createAccount(AccountRequest("Banco", AccountType.BANK, Currency.ARS)) })
            val wallet = value(transport.execute { api.createAccount(AccountRequest("Billetera", AccountType.WALLET, Currency.ARS)) })
            val page = transport.execute { api.accounts(mapOf("per_page" to "1")) }
            assertIs<ApiResult.Success<List<AccountDto>>>(page); assertEquals(1, page.meta.page); assertEquals(2L, page.meta.total); assertEquals(1, page.value.size)
            assertEquals(bank.id, value(transport.execute { api.account(bank.id) }).id)
            val renamed = value(transport.execute { api.patchAccount(bank.id, bank.version, CatalogPatch(name = "Banco principal")) })
            value(transport.execute { api.archiveAccount(bank.id, renamed.version) })
            val archived = value(transport.execute { api.account(bank.id) }); assertTrue(archived.archived)
            value(transport.execute { api.patchAccount(bank.id, archived.version, CatalogPatch(archived = false)) })
            val salary = value(transport.execute { api.createCategory(CategoryRequest("Trabajo", CategoryKind.INCOME)) })
            val food = value(transport.execute { api.createCategory(CategoryRequest("Comida", CategoryKind.EXPENSE)) })
            assertEquals(2, value(transport.execute { api.categories() }).size)
            val renamedFood = value(transport.execute { api.patchCategory(food.id, food.version, CatalogPatch(name = "Alimentación")) })
            value(transport.execute { api.archiveCategory(food.id, renamedFood.version) })
            val archivedFood = value(transport.execute { api.category(food.id) }); assertTrue(archivedFood.archived)
            value(transport.execute { api.patchCategory(food.id, archivedFood.version, CatalogPatch(archived = false)) })
            val income = value(transport.execute { api.createMovement(UUID.randomUUID().toString(), MovementRequest(MovementKind.INCOME, bank.id, Currency.ARS, "1000.20", "2026-11-01", categoryId = salary.id)) })
            val request = MovementRequest(MovementKind.EXPENSE, bank.id, Currency.ARS, "25.05", "2026-11-10", categoryId = food.id, description = "Compra 🌿\n con espacios ")
            val key = UUID.randomUUID().toString()
            val expense = value(transport.execute { api.createMovement(key, request) })
            val replay = transport.execute { api.createMovement(key, request) }
            assertIs<ApiResult.Success<MovementDto>>(replay); assertTrue(replay.replayed); assertEquals(expense.id, replay.value.id)
            val transfer = value(transport.execute { api.createMovement(UUID.randomUUID().toString(), MovementRequest(MovementKind.TRANSFER, bank.id, Currency.ARS, "100.10", "2026-11-11", destinationAccountId = wallet.id)) })
            assertEquals(transfer.id, value(transport.execute { api.movements(mapOf("account_id" to wallet.id, "kind" to "transfer")) }).single().id)
            assertEquals(income.id, value(transport.execute { api.movement(income.id) }).id)
            val edited = value(transport.execute { api.patchMovement(expense.id, expense.version, MovementPatch(amount = "30.05", description = "")) })
            assertEquals("", edited.description)
            val stale = transport.execute { api.patchMovement(expense.id, expense.version, MovementPatch(amount = "1.00")) }
            assertIs<ApiResult.HttpFailure>(stale); assertEquals("VERSION_CONFLICT", stale.code)
            val summary = value(transport.execute { api.summary("2026-11-01", "2026-11-30", "ARS") }).currencies.single()
            assertEquals("970.15", summary.closingBalance); assertEquals("1000.20", summary.income); assertEquals("30.05", summary.expense)
            val budget = value(transport.execute { api.createBudget(BudgetRequest(food.id, Currency.ARS, "2026-11", "100.10")) })
            assertEquals("70.05", value(transport.execute { api.budget(budget.id) }).remaining)
            assertEquals(budget.id, value(transport.execute { api.budgets(mapOf("month" to "2026-11")) }).single().id)
            val changedBudget = value(transport.execute { api.patchBudget(budget.id, budget.version, BudgetPatch("90.10")) })
            assertEquals("60.05", changedBudget.remaining)
            value(transport.execute { api.deleteBudget(budget.id, changedBudget.version) })
            value(transport.execute { api.deleteMovement(expense.id, edited.version) })
            value(transport.execute { api.deleteMovement(transfer.id, transfer.version) })
            assertEquals("1000.20", value(transport.execute { api.account(bank.id) }).balance)
            assertEquals("0.00", value(transport.execute { api.account(wallet.id) }).balance)
            assertEquals("1000.20", ExactMoney.add(value(transport.execute { api.account(bank.id) }).balance, value(transport.execute { api.account(wallet.id) }).balance))
            assertTrue(domainValue(auth.logout()).remoteConfirmed); assertNull(store.read())
            val denied = transport.execute { api.me() }; assertIs<ApiResult.HttpFailure>(denied); assertEquals(401, denied.status)
        }
    }
    @Test fun androidAuthenticationStateAgainstPhp() = runBlocking {
        val base = System.getenv("FIPEPHP_TEST_BASE_URL")
        assumeTrue("Requiere el runner desechable --android-tests", base != null)
        require(System.getenv("AUTH_TEST_MODE") == "1" && base!!.matches(Regex("http://127\\.0\\.0\\.1:[0-9]+/api/v1/")))
        val prefix = System.getenv("FIPEPHP_TEST_PREFIX")
        require(prefix != null && prefix.matches(Regex("auth_[a-f0-9]{32}_")))
        val endpoint = ApiEndpoint(base, true)
        val store = MemoryStore(); val sessions = SessionCoordinator(store, endpoint.scope)
        ApiClient(endpoint, sessions).use { client ->
            val repository = RemoteSessionRepository(client.service, sessions, ApiTransport())
            val scope = CoroutineScope(coroutineContext + SupervisorJob())
            try {
                val controller = AuthController(repository, scope)
                suspend fun awaitForm(message: AuthMessage? = null): AuthState.Form = withTimeout(20000) {
                    controller.state.first { it is AuthState.Form && !it.busy && (message == null || it.feedback.message == message) } as AuthState.Form
                }
                suspend fun awaitProfile(): AuthState.Profile = withTimeout(20000) {
                    controller.state.first { it is AuthState.Profile && it.expiresAt != null } as AuthState.Profile
                }
                val email = prefix + "android_session@example.invalid"
                val password = "  contraseña Android 🌿  "
                awaitForm(); controller.show(AuthMode.REGISTER)
                controller.submit("Álex Sesión", email, password, password)
                assertEquals(email, awaitForm(AuthMessage.REGISTERED).email)
                assertNull(store.read(), "Registrar no debe crear sesión")
                controller.submit("", email, password.trim(), "")
                awaitForm(AuthMessage.INVALID_CREDENTIALS); assertNull(store.read())
                controller.submit("", email, password, "")
                val profile = awaitProfile(); assertEquals(email, profile.user.email)
                assertFalse(controller.state.value.toString().contains(password))
                // Un coordinador/cliente nuevo recupera el token persistido y consulta /me.
                val recoveredSessions = SessionCoordinator(store, endpoint.scope)
                ApiClient(endpoint, recoveredSessions).use { recovered ->
                    assertEquals(profile.user.id, domainValue(RemoteSessionRepository(recovered.service, recoveredSessions, ApiTransport()).currentUser()).id)
                }
                value(ApiTransport().execute { client.service.logout() }) // Revocación en otra superficie.
                val revoked = repository.currentUser(); assertIs<AppResult.Failure>(revoked)
                awaitForm(AuthMessage.SESSION_ENDED); assertNull(store.read())
                controller.submit("", email, password, ""); awaitProfile()
                controller.logout()
                assertIs<AuthState.Form>(controller.state.value) // El perfil desaparece inmediatamente.
                awaitForm(AuthMessage.LOGGED_OUT); assertNull(store.read())
                controller.show(AuthMode.REGISTER)
                controller.submit("Otra cuenta", email, password, password)
                awaitForm(AuthMessage.EMAIL_TAKEN); assertNull(store.read())
            } finally { scope.cancel() }
        }
    }

}
