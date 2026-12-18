package ar.com.fipephp.core.domain

import java.time.Instant

data class User(val id: String, val name: String, val email: String, val timezone: String, val createdAt: Instant, val updatedAt: Instant)
class Credentials(val email: String, val password: String) { override fun toString() = "Credentials([redacted])" }
class Registration(val name: String, val email: String, val password: String) { override fun toString() = "Registration([redacted])" }
enum class FailureReason { UNAUTHENTICATED, VALIDATION, CONFLICT, RATE_LIMIT, NOT_FOUND, UNAVAILABLE, PROTOCOL, STORAGE, SUPERSEDED }
sealed interface AppResult<out T> {
    data class Success<T>(val value: T) : AppResult<T>
    class Failure(val reason: FailureReason, val code: String? = null, val message: String? = null,
        val fields: Map<String, List<String>> = emptyMap(), val retryAfterSeconds: Long? = null, val requestId: String? = null) : AppResult<Nothing> {
        override fun toString() = "Failure(reason=$reason, code=$code)"
    }
}
fun interface AvailabilityRepository { suspend fun check(): AppResult<Boolean> }
