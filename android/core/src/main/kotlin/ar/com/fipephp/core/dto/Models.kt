package ar.com.fipephp.core.dto

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable enum class Currency { ARS, USD }
@Serializable enum class AccountType { @SerialName("cash") CASH, @SerialName("bank") BANK, @SerialName("wallet") WALLET }
@Serializable enum class CategoryKind { @SerialName("income") INCOME, @SerialName("expense") EXPENSE }
@Serializable enum class MovementKind { @SerialName("income") INCOME, @SerialName("expense") EXPENSE, @SerialName("transfer") TRANSFER }

@Serializable data class MetaDto(@SerialName("request_id") val requestId: String, val page: Int? = null, @SerialName("per_page") val perPage: Int? = null, val total: Long? = null)
@Serializable data class ErrorDto(val code: String, val message: String, val fields: Map<String, List<String>>)
@Serializable data class Envelope<T>(val data: T?, val error: ErrorDto?, val meta: MetaDto)
@Serializable data class HealthDto(val status: String)
@Serializable data class IdResultDto(val id: IdText)
@Serializable data class LogoutDto(val revoked: Boolean)
@Serializable data class CurrencyDto(val code: Currency, @SerialName("minor_units") val minorUnits: Int)
@Serializable data class UserDto(val id: IdText, val name: String, val email: String, val timezone: String,
    @SerialName("created_at") val createdAt: TimestampText, @SerialName("updated_at") val updatedAt: TimestampText)

@Serializable class RegisterRequest(val name: String, val email: String, val password: String) {
    override fun toString() = "RegisterRequest([redacted])"
}
@Serializable class LoginRequest(val email: String, val password: String) {
    override fun toString() = "LoginRequest([redacted])"
}
@Serializable class SessionDto(val token: String, @SerialName("token_type") val tokenType: String,
    @SerialName("expires_at") val expiresAt: TimestampText, val user: UserDto) {
    override fun toString() = "SessionDto([redacted])"
}
@Serializable data class AccountDto(val id: IdText, val version: IdText, val name: String, val type: AccountType, val currency: Currency, val balance: MoneyText, val archived: Boolean,
    @SerialName("created_at") val createdAt: TimestampText, @SerialName("updated_at") val updatedAt: TimestampText)
@Serializable data class AccountRequest(val name: String, val type: AccountType, val currency: Currency)
@Serializable data class CatalogPatch(val name: String? = null, val archived: Boolean? = null)
@Serializable data class CategoryDto(val id: IdText, val version: IdText, val name: String, val kind: CategoryKind, val archived: Boolean,
    @SerialName("created_at") val createdAt: TimestampText, @SerialName("updated_at") val updatedAt: TimestampText)
@Serializable data class CategoryRequest(val name: String, val kind: CategoryKind)

@Serializable data class MovementDto(val id: IdText, val version: IdText, val kind: MovementKind,
    @SerialName("account_id") val accountId: IdText, @SerialName("destination_account_id") val destinationAccountId: IdText?,
    @SerialName("category_id") val categoryId: IdText?, val currency: Currency, val amount: PositiveMoneyText,
    @SerialName("occurred_on") val occurredOn: DateText, val description: String,
    @SerialName("created_at") val createdAt: TimestampText, @SerialName("updated_at") val updatedAt: TimestampText)
@Serializable data class MovementRequest(val kind: MovementKind, @SerialName("account_id") val accountId: IdText,
    val currency: Currency, val amount: PositiveMoneyText, @SerialName("occurred_on") val occurredOn: DateText,
    @SerialName("destination_account_id") val destinationAccountId: IdText? = null, @SerialName("category_id") val categoryId: IdText? = null, val description: String = "")
// Con kind inmutable, una relación válida nunca se borra: los null opcionales se omiten.
@Serializable data class MovementPatch(@SerialName("account_id") val accountId: IdText? = null,
    @SerialName("destination_account_id") val destinationAccountId: IdText? = null, @SerialName("category_id") val categoryId: IdText? = null,
    val amount: PositiveMoneyText? = null, @SerialName("occurred_on") val occurredOn: DateText? = null, val description: String? = null)
@Serializable data class BudgetDto(val id: IdText, val version: IdText, @SerialName("category_id") val categoryId: IdText,
    val currency: Currency, val month: MonthText, val amount: PositiveMoneyText, val spent: MoneyText, val remaining: MoneyText,
    @SerialName("created_at") val createdAt: TimestampText, @SerialName("updated_at") val updatedAt: TimestampText)
@Serializable data class BudgetRequest(@SerialName("category_id") val categoryId: IdText, val currency: Currency, val month: MonthText, val amount: PositiveMoneyText)
@Serializable data class BudgetPatch(val amount: PositiveMoneyText)
@Serializable data class CategoryTotalDto(@SerialName("category_id") val categoryId: IdText, val kind: CategoryKind, val total: MoneyText)
@Serializable data class CurrencySummaryDto(val currency: Currency, @SerialName("opening_balance") val openingBalance: MoneyText,
    val income: MoneyText, val expense: MoneyText, val net: MoneyText, @SerialName("closing_balance") val closingBalance: MoneyText,
    val categories: List<CategoryTotalDto>)
@Serializable data class SummaryDto(val from: DateText, val to: DateText, val currencies: List<CurrencySummaryDto>)
