package ar.com.fipephp.core

import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.presentation.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.test.*
import kotlin.test.*
import org.junit.Test

private val reader = User("1", "Álex", "a@example.invalid", "America/Argentina/Buenos_Aires", Instant.EPOCH, Instant.EPOCH)
private val readClock = Clock.fixed(Instant.parse("2027-01-01T01:00:00Z"), ZoneOffset.UTC)
private val balance = BalanceSummary("0.00", "100.10", "0.01", "100.09", "100.09", emptyList())
private class ReadFake : FinanceRepository {
    var calls = 0
    var total = 21L
    var read: suspend (FinanceFilter) -> AppResult<BalanceSummary> = { AppResult.Success(balance) }
    override suspend fun catalog(): AppResult<FinanceCatalog> = AppResult.Success(FinanceCatalog(
        listOf(AccountRef("1", "Archivada", MoneyCurrency.ARS, true)), listOf(CategoryRef("2", "Comida", EntryKind.EXPENSE, true))))
    override suspend fun summary(filter: FinanceFilter): AppResult<BalanceSummary> { calls++; return read(filter) }
    override suspend fun entries(filter: FinanceFilter, page: Int) = AppResult.Success(EntryPage(emptyList(), page, 20, total))
}
@OptIn(ExperimentalCoroutinesApi::class)
class FinanceControllerTest {
    @Test fun firstMonthUsesUserTimezoneAndLoadsExactBalance() = runTest {
        val controller = FinanceController(ReadFake(), backgroundScope, readClock)
        controller.activate(reader); runCurrent()
        assertEquals("2026-12-01", controller.state.value.filter?.from.toString())
        assertEquals("2026-12-31", controller.state.value.filter?.to.toString())
        assertEquals("100.09", controller.state.value.summary?.closing)
        assertTrue(controller.state.value.catalog!!.accounts.single().archived)
    }
    @Test fun invalidDatesNeverSendQueriesAndHideEarlierResults() = runTest {
        val repository = ReadFake(); val controller = FinanceController(repository, backgroundScope, readClock)
        controller.activate(reader); runCurrent(); val calls = repository.calls
        controller.apply("2026-02-29", "2026-01-01", MoneyCurrency.ARS, null, null, null); runCurrent()
        assertEquals(calls, repository.calls); assertNull(controller.state.value.summary)
        assertEquals(FailureReason.VALIDATION, controller.state.value.failure?.reason)
        controller.apply("2026-12-31", "2026-12-01", MoneyCurrency.ARS, null, null, null)
        assertTrue(controller.state.value.failure!!.fields.containsKey("to"))
        controller.apply("2026-12-01", "2026-12-31", MoneyCurrency.ARS, null, "99", null)
        assertTrue(controller.state.value.failure!!.fields.containsKey("account_id"))
    }
    @Test fun pageChangesAreBoundedAndApplyingFiltersReturnsToFirstPage() = runTest {
        val controller = FinanceController(ReadFake(), backgroundScope, readClock)
        controller.activate(reader); runCurrent(); controller.next(); runCurrent()
        assertEquals(2, controller.state.value.page)
        controller.next(); runCurrent(); assertEquals(2, controller.state.value.page)
        controller.apply("2026-11-01", "2026-11-30", MoneyCurrency.USD, EntryKind.TRANSFER, "1", null); runCurrent()
        assertEquals(1, controller.state.value.page); assertEquals(MoneyCurrency.USD, controller.state.value.filter?.currency)
        assertEquals(EntryKind.TRANSFER, controller.state.value.filter?.kind)
    }
    @Test fun lateCancelledFilterResponseCannotReplaceLatestCurrency() = runTest {
        val late = CompletableDeferred<AppResult<BalanceSummary>>()
        val repository = ReadFake().apply { read = { if (it.currency == MoneyCurrency.ARS) withContext(NonCancellable) { late.await() } else AppResult.Success(balance.copy(closing = "9.00")) } }
        val controller = FinanceController(repository, backgroundScope, readClock)
        controller.activate(reader); runCurrent()
        controller.apply("2026-12-01", "2026-12-31", MoneyCurrency.USD, null, null, null); runCurrent()
        assertEquals("9.00", controller.state.value.summary?.closing)
        late.complete(AppResult.Success(balance)); runCurrent()
        assertEquals("9.00", controller.state.value.summary?.closing)
        assertEquals(MoneyCurrency.USD, controller.state.value.filter?.currency)
    }
    @Test fun logoutRemovesCatalogAndResultsEvenIfAnOldReadFinishes() = runTest {
        val late = CompletableDeferred<AppResult<BalanceSummary>>()
        val repository = ReadFake().apply { read = { withContext(NonCancellable) { late.await() } } }
        val controller = FinanceController(repository, backgroundScope, readClock)
        controller.activate(reader); runCurrent(); controller.suspendSession(forget = true)
        late.complete(AppResult.Success(balance)); runCurrent()
        assertEquals(FinanceState(), controller.state.value)
    }
    @Test fun foregroundVerificationPreservesFiltersButAnotherUserGetsFreshDefaults() = runTest {
        val controller = FinanceController(ReadFake(), backgroundScope, readClock)
        controller.activate(reader); runCurrent()
        controller.apply("2026-01-01", "2026-01-31", MoneyCurrency.USD, null, null, null); runCurrent()
        controller.tab(FinanceTab.ENTRIES); controller.suspendSession(forget = false)
        assertNull(controller.state.value.entries); assertNull(controller.state.value.catalog)
        controller.activate(reader); runCurrent()
        assertEquals("2026-01-01", controller.state.value.filter!!.from.toString())
        assertEquals(FinanceTab.ENTRIES, controller.state.value.tab)
        controller.activate(reader.copy(id = "2")); runCurrent()
        assertEquals(MoneyCurrency.ARS, controller.state.value.filter?.currency)
        assertEquals(FinanceTab.SUMMARY, controller.state.value.tab)
        assertEquals("2", controller.state.value.ownerId)
    }
    @Test fun networkErrorsClearAmountsInsteadOfPretendingBalanceIsZero() = runTest {
        val repository = ReadFake(); val controller = FinanceController(repository, backgroundScope, readClock)
        controller.activate(reader); runCurrent()
        repository.read = { AppResult.Failure(FailureReason.UNAVAILABLE) }; controller.refresh(); runCurrent()
        assertNull(controller.state.value.summary); assertNull(controller.state.value.entries)
        assertEquals(FailureReason.UNAVAILABLE, controller.state.value.failure?.reason)
        assertFalse(controller.state.value.loading)
    }
    @Test fun decimalDisplayNeverRoundsLargeAmountsOrConvertsToFloatingPoint() {
        assertEquals("ARS 199.999.999.999.999.999,98", MoneyDisplay.format("199999999999999999.98", MoneyCurrency.ARS))
        assertEquals("USD -0,01", MoneyDisplay.format("-0.01", MoneyCurrency.USD))
        assertFailsWith<IllegalArgumentException> { MoneyDisplay.format("1.001", MoneyCurrency.ARS) }
        assertTrue(EntryPage(emptyList(), Int.MAX_VALUE, 20, Long.MAX_VALUE).hasPrevious)
        assertFalse(EntryPage(emptyList(), Int.MAX_VALUE, 20, Long.MAX_VALUE).hasNext)
    }
}
