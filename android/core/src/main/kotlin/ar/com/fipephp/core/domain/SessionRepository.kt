package ar.com.fipephp.core.domain

data class LogoutStatus(val remoteConfirmed: Boolean)
interface SessionRepository {
    suspend fun register(request: Registration): AppResult<User>
    suspend fun login(request: Credentials): AppResult<User>
    suspend fun currentUser(): AppResult<User>
    suspend fun logout(): AppResult<LogoutStatus>
}
