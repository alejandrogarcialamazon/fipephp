package ar.com.fipephp.core.domain

import java.time.Instant
import kotlinx.coroutines.flow.Flow

sealed interface SessionStatus {
    data class Active(val expiresAt: Instant, val revision: Long = 0) : SessionStatus
    data object SignedOut : SessionStatus
    data object Unavailable : SessionStatus
}

data class LogoutStatus(val remoteConfirmed: Boolean)
interface SessionRepository {
    val sessionStatus: Flow<SessionStatus>
    suspend fun register(request: Registration): AppResult<User>
    suspend fun login(request: Credentials): AppResult<User>
    suspend fun currentUser(): AppResult<User>
    suspend fun logout(): AppResult<LogoutStatus>
}
