package ar.com.fipephp.core.data

import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.*
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class RemoteFinanceRepository(private val api: FipeApi, private val sessions: SessionCoordinator,
                              private val transport: ApiTransport) : FinanceRepository {
    private suspend fun <T> bound(block: suspend (BoundSession) -> AppResult<T>): AppResult<T> = withContext(Dispatchers.IO) {
        try {
            val session = sessions.active() ?: return@withContext AppResult.Failure(FailureReason.UNAUTHENTICATED)
            val result = block(BoundSession(session))
            if (sessions.active()?.token != session.token) AppResult.Failure(FailureReason.UNAUTHENTICATED)
            else result
        } catch (_: SessionStorageException) { AppResult.Failure(FailureReason.STORAGE) }
    }
    private suspend fun <T : Any> allPages(call: suspend (Int) -> ApiResult<List<T>>, id: (T) -> String): AppResult<List<T>> {
        val items = mutableListOf<T>(); val seen = mutableSetOf<String>()
        var page = 1; var expectedTotal: Long? = null
        while (true) {
            when (val response = call(page)) {
                is ApiResult.Success -> {
                    val total = response.meta.total
                    if (response.meta.page != page || response.meta.perPage != 100 || total == null || total < 0)
                        return AppResult.Failure(FailureReason.PROTOCOL)
                    if (expectedTotal != null && total != expectedTotal) return AppResult.Failure(FailureReason.UNAVAILABLE)
                    expectedTotal = total
                    val expectedSize = (total - items.size).coerceIn(0, 100).toInt()
                    if (response.value.size != expectedSize || response.value.any { !seen.add(id(it)) })
                        return AppResult.Failure(FailureReason.PROTOCOL)
                    items.addAll(response.value)
                    if (items.size.toLong() == total) return AppResult.Success(items)
                    if (page == Int.MAX_VALUE) return AppResult.Failure(FailureReason.PROTOCOL)
                    page++
                }
                else -> return response.failure().toDomain { error("Sin valor") }
            }
        }
    }
    override suspend fun catalog(): AppResult<FinanceCatalog> = bound { session ->
        val accounts = allPages({ page -> transport.execute { api.accounts(mapOf("archived" to "all", "page" to "$page", "per_page" to "100"), session) } }, AccountDto::id)
        if (accounts is AppResult.Failure) return@bound accounts
        val categories = allPages({ page -> transport.execute { api.categories(mapOf("archived" to "all", "page" to "$page", "per_page" to "100"), session) } }, CategoryDto::id)
        if (categories is AppResult.Failure) return@bound categories
        AppResult.Success(FinanceCatalog((accounts as AppResult.Success).value.map {
            AccountRef(it.id, it.name, MoneyCurrency.valueOf(it.currency.name), it.archived)
        }, (categories as AppResult.Success).value.map {
            CategoryRef(it.id, it.name, EntryKind.valueOf(it.kind.name), it.archived)
        }))
    }
    override suspend fun summary(filter: FinanceFilter): AppResult<BalanceSummary> = bound { session ->
        when (val response = transport.execute { api.summary(filter.from.toString(), filter.to.toString(), filter.currency.name, session) }) {
            is ApiResult.Success -> {
                val data = response.value
                if (data.from != filter.from.toString() || data.to != filter.to.toString() ||
                    data.currencies.size > 1 || data.currencies.any { it.currency.name != filter.currency.name })
                    return@bound AppResult.Failure(FailureReason.PROTOCOL)
                if (data.currencies.isEmpty()) return@bound AppResult.Success(
                    BalanceSummary("0.00", "0.00", "0.00", "0.00", "0.00", emptyList(), hasAccounts = false))
                val balance = data.currencies.single()
                if (ExactMoney.subtract(balance.income, balance.expense) != balance.net ||
                    ExactMoney.add(balance.openingBalance, balance.net) != balance.closingBalance)
                    return@bound AppResult.Failure(FailureReason.PROTOCOL)
                AppResult.Success(BalanceSummary(balance.openingBalance, balance.income, balance.expense, balance.net,
                    balance.closingBalance, balance.categories.map { CategoryAmount(it.categoryId, EntryKind.valueOf(it.kind.name), it.total) }))
            }
            else -> response.failure().toDomain { error("Sin valor") }
        }
    }
    override suspend fun entries(filter: FinanceFilter, page: Int): AppResult<EntryPage> = bound { session ->
        if (page < 1) return@bound AppResult.Failure(FailureReason.VALIDATION)
        val query = mutableMapOf("from" to filter.from.toString(), "to" to filter.to.toString(),
            "currency" to filter.currency.name, "page" to "$page", "per_page" to "20")
        filter.kind?.let { query["kind"] = it.name.lowercase() }
        filter.accountId?.let { query["account_id"] = it }
        filter.categoryId?.let { query["category_id"] = it }
        when (val response = transport.execute { api.movements(query, session) }) {
            is ApiResult.Success -> {
                val total = response.meta.total
                val expectedSize = total?.let { (it - (page.toLong() - 1) * 20).coerceIn(0, 20).toInt() }
                if (response.meta.page != page || response.meta.perPage != 20 || total == null || total < 0 ||
                    response.value.size != expectedSize || response.value.map { it.id }.distinct().size != response.value.size ||
                    response.value.any { (it.kind == MovementKind.TRANSFER && (it.destinationAccountId == null || it.categoryId != null || it.destinationAccountId == it.accountId)) ||
                        (it.kind != MovementKind.TRANSFER && (it.categoryId == null || it.destinationAccountId != null)) ||
                        (filter.kind != null && it.kind.name != filter.kind.name) ||
                        (filter.accountId != null && filter.accountId != it.accountId && filter.accountId != it.destinationAccountId) ||
                        (filter.categoryId != null && filter.categoryId != it.categoryId) || it.currency.name != filter.currency.name ||
                        it.occurredOn < filter.from.toString() || it.occurredOn > filter.to.toString() })
                    return@bound AppResult.Failure(FailureReason.PROTOCOL)
                AppResult.Success(EntryPage(response.value.map {
                    Entry(it.id, EntryKind.valueOf(it.kind.name), it.accountId, it.destinationAccountId, it.categoryId,
                        MoneyCurrency.valueOf(it.currency.name), it.amount, LocalDate.parse(it.occurredOn), it.description)
                }, page, 20, total))
            }
            else -> response.failure().toDomain { error("Sin valor") }
        }
    }
}
