package ar.com.fipephp.core.data

import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.network.*
import ar.com.fipephp.core.session.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class RemoteSessionRepository(private val api: FipeApi, private val sessions: SessionCoordinator, private val transport: ApiTransport) : SessionRepository {
    override suspend fun register(request: Registration) = transport.execute { api.register(RegisterRequest(request.name, request.email, request.password)) }.toDomain { it.toUser() }
    override suspend fun login(request: Credentials): AppResult<User> = withContext(Dispatchers.IO) {
        val ticket = sessions.beginLogin()
        when (val result = transport.execute { api.login(LoginRequest(request.email, request.password)) }) {
            is ApiResult.Success -> {
                val session = result.value
                if (session.tokenType != "Bearer") return@withContext AppResult.Failure(FailureReason.PROTOCOL)
                val stored = StoredSession(session.token, session.expiresAt, sessions.endpoint)
                if (!sessions.validBinding(stored)) return@withContext AppResult.Failure(FailureReason.PROTOCOL)
                try {
                    if (!sessions.completeLogin(ticket, stored)) AppResult.Failure(FailureReason.SUPERSEDED)
                    else AppResult.Success(session.user.toUser())
                } catch (_: SessionStorageException) { AppResult.Failure(FailureReason.STORAGE) }
            }
            else -> result.failure().toDomain { error("Sin valor") }
        }
    }
    override suspend fun currentUser(): AppResult<User> = withContext(Dispatchers.IO) {
        try {
            val session = sessions.active()
            if (session == null) AppResult.Failure(FailureReason.UNAUTHENTICATED)
            else transport.execute { api.me(BoundSession(session)) }.toDomain { it.toUser() }
        } catch (_: SessionStorageException) { AppResult.Failure(FailureReason.STORAGE) }
    }
    override suspend fun logout(): AppResult<LogoutStatus> = withContext(Dispatchers.IO) {
        val previous = try { sessions.beginLogout() } catch (_: SessionStorageException) { return@withContext AppResult.Failure(FailureReason.STORAGE) }
        if (previous == null) return@withContext AppResult.Success(LogoutStatus(false))
        when (val result = transport.execute { api.logout(BoundSession(previous)) }) {
            is ApiResult.Success -> if (result.value.revoked) AppResult.Success(LogoutStatus(true)) else AppResult.Failure(FailureReason.PROTOCOL)
            is ApiResult.HttpFailure -> if (result.status == 401) AppResult.Success(LogoutStatus(true)) else result.toDomain { error("Sin valor") }
            else -> result.failure().toDomain { error("Sin valor") }
        }
    }
}
