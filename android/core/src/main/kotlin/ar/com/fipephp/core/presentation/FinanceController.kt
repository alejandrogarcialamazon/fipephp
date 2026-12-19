package ar.com.fipephp.core.presentation

import ar.com.fipephp.core.domain.*
import java.time.Clock
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class FinanceTab { SUMMARY, ENTRIES, PROFILE }
data class FinanceState(val authorized: Boolean = false, val ownerId: String? = null, val tab: FinanceTab = FinanceTab.SUMMARY,
    val filter: FinanceFilter? = null, val catalog: FinanceCatalog? = null, val page: Int = 1,
    val loading: Boolean = false, val summary: BalanceSummary? = null, val entries: EntryPage? = null,
    val failure: AppResult.Failure? = null)

class FinanceController(private val repository: FinanceRepository, private val scope: CoroutineScope,
                        private val clock: Clock = Clock.systemUTC()) {
    private val mutableState = MutableStateFlow(FinanceState())
    val state = mutableState.asStateFlow()
    private var owner: String? = null
    private var generation = 0L
    private var request: Job? = null
    fun suspendSession(forget: Boolean) {
        generation++; request?.cancel()
        if (forget) { owner = null; mutableState.value = FinanceState() }
        else mutableState.value = mutableState.value.copy(authorized = false, loading = false,
            summary = null, entries = null, catalog = null, failure = null)
    }
    fun activate(user: User) {
        if (state.value.authorized && owner == user.id) return
        if (owner != user.id || state.value.filter == null) {
            val zone = runCatching { ZoneId.of(user.timezone) }.getOrDefault(ZoneId.of("UTC"))
            val month = YearMonth.now(clock.withZone(zone))
            mutableState.value = FinanceState(filter = FinanceFilter(month.atDay(1), month.atEndOfMonth(), MoneyCurrency.ARS))
        }
        owner = user.id
        mutableState.value = state.value.copy(authorized = true, ownerId = user.id)
        load(refreshCatalog = true)
    }
    fun tab(tab: FinanceTab) { if (state.value.authorized) mutableState.value = state.value.copy(tab = tab) }
    fun apply(from: String, to: String, currency: MoneyCurrency, kind: EntryKind?, accountId: String?, categoryId: String?) {
        if (!state.value.authorized) return
        val errors = mutableMapOf<String, List<String>>()
        fun date(value: String, field: String): LocalDate? = runCatching {
            require(value.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")))
            LocalDate.parse(value).also { require(it.year in 1900..9999) }
        }.getOrElse { errors[field] = listOf("Usá una fecha válida AAAA-MM-DD, entre 1900 y 9999."); null }
        val start = date(from, "from"); val end = date(to, "to")
        if (start != null && end != null && start > end) errors["to"] = listOf("Hasta debe ser igual o posterior a Desde.")
        if (accountId != null && state.value.catalog?.accounts?.none { it.id == accountId } != false)
            errors["account_id"] = listOf("Actualizá y elegí una cuenta del catálogo.")
        if (categoryId != null && state.value.catalog?.categories?.none { it.id == categoryId } != false)
            errors["category_id"] = listOf("Actualizá y elegí una categoría del catálogo.")
        generation++; request?.cancel()
        if (errors.isNotEmpty()) {
            mutableState.value = state.value.copy(loading = false, summary = null, entries = null,
                failure = AppResult.Failure(FailureReason.VALIDATION, fields = errors))
            return
        }
        mutableState.value = state.value.copy(filter = FinanceFilter(start!!, end!!, currency, kind, accountId, categoryId), page = 1)
        load(refreshCatalog = false)
    }
    fun refresh() {
        if (!state.value.authorized) return
        mutableState.value = state.value.copy(page = 1)
        load(refreshCatalog = true)
    }
    fun next() {
        if (state.value.loading || state.value.entries?.hasNext != true) return
        mutableState.value = state.value.copy(page = state.value.page + 1); load(false)
    }
    fun previous() {
        if (state.value.loading || state.value.page <= 1) return
        mutableState.value = state.value.copy(page = state.value.page - 1); load(false)
    }
    private fun load(refreshCatalog: Boolean) {
        val current = state.value
        if (!current.authorized || current.filter == null) return
        val ticket = ++generation; request?.cancel()
        mutableState.value = current.copy(loading = true, summary = null, entries = null, failure = null,
            catalog = if (refreshCatalog) null else current.catalog)
        request = scope.launch {
            var catalog = state.value.catalog
            if (catalog == null) when (val result = repository.catalog()) {
                is AppResult.Success -> catalog = result.value
                is AppResult.Failure -> { failed(ticket, result); return@launch }
            }
            if (ticket != generation) return@launch
            val summary = when (val result = repository.summary(current.filter)) {
                is AppResult.Success -> result.value
                is AppResult.Failure -> { failed(ticket, result); return@launch }
            }
            if (ticket != generation) return@launch
            val entries = when (val result = repository.entries(current.filter, current.page)) {
                is AppResult.Success -> result.value
                is AppResult.Failure -> { failed(ticket, result); return@launch }
            }
            if (ticket == generation) mutableState.value = state.value.copy(loading = false, catalog = catalog,
                summary = summary, entries = entries, failure = null)
        }
    }
    private fun failed(ticket: Long, failure: AppResult.Failure) {
        if (ticket != generation) return
        mutableState.value = state.value.copy(loading = false, summary = null, entries = null, failure = failure)
    }
}
object MoneyDisplay {
    fun format(text: String, currency: MoneyCurrency): String {
        ExactMoney.parse(text)
        val negative = text.startsWith('-')
        val parts = text.removePrefix("-").split('.')
        val integer = parts[0].reversed().chunked(3).joinToString(".").reversed()
        return "${currency.name} ${if (negative) "-" else ""}$integer,${parts[1]}"
    }
}
