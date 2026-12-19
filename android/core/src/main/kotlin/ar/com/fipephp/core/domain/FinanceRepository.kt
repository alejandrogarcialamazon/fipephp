package ar.com.fipephp.core.domain

import java.time.LocalDate

enum class MoneyCurrency { ARS, USD }
enum class EntryKind { INCOME, EXPENSE, TRANSFER }
data class AccountRef(val id: String, val name: String, val currency: MoneyCurrency, val archived: Boolean)
data class CategoryRef(val id: String, val name: String, val kind: EntryKind, val archived: Boolean)
data class FinanceCatalog(val accounts: List<AccountRef>, val categories: List<CategoryRef>)
data class FinanceFilter(val from: LocalDate, val to: LocalDate, val currency: MoneyCurrency,
    val kind: EntryKind? = null, val accountId: String? = null, val categoryId: String? = null)
data class CategoryAmount(val categoryId: String, val kind: EntryKind, val total: String)
data class BalanceSummary(val opening: String, val income: String, val expense: String,
    val net: String, val closing: String, val categories: List<CategoryAmount>, val hasAccounts: Boolean = true)
data class Entry(val id: String, val kind: EntryKind, val accountId: String, val destinationAccountId: String?,
    val categoryId: String?, val currency: MoneyCurrency, val amount: String, val occurredOn: LocalDate, val description: String)
data class EntryPage(val items: List<Entry>, val page: Int, val perPage: Int, val total: Long) {
    val hasPrevious get() = page > 1
    val hasNext get() = page < Int.MAX_VALUE && page.toLong() * perPage < total
}
interface FinanceRepository {
    suspend fun catalog(): AppResult<FinanceCatalog>
    suspend fun summary(filter: FinanceFilter): AppResult<BalanceSummary>
    suspend fun entries(filter: FinanceFilter, page: Int): AppResult<EntryPage>
}
