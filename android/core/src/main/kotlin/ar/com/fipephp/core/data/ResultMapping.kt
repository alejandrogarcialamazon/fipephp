package ar.com.fipephp.core.data

import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.dto.UserDto
import ar.com.fipephp.core.network.*
import java.time.Instant

internal fun UserDto.toUser() = User(id, name, email, timezone, Instant.parse(createdAt), Instant.parse(updatedAt))
internal fun <T, R> ApiResult<T>.toDomain(transform: (T) -> R): AppResult<R> = when (this) {
    is ApiResult.Success -> AppResult.Success(transform(value))
    is ApiResult.HttpFailure -> AppResult.Failure(when (status) {
        401 -> FailureReason.UNAUTHENTICATED
        400, 413, 415, 422 -> FailureReason.VALIDATION
        409, 428 -> FailureReason.CONFLICT
        429 -> FailureReason.RATE_LIMIT
        404 -> FailureReason.NOT_FOUND
        else -> FailureReason.UNAVAILABLE
    }, code, message, fields, retryAfter, requestId)
    ApiResult.NetworkFailure -> AppResult.Failure(FailureReason.UNAVAILABLE)
    ApiResult.ProtocolFailure -> AppResult.Failure(FailureReason.PROTOCOL)
    ApiResult.StorageFailure -> AppResult.Failure(FailureReason.STORAGE)
    ApiResult.Superseded -> AppResult.Failure(FailureReason.SUPERSEDED)
}
class RemoteAvailabilityRepository(private val api: FipeApi, private val transport: ApiTransport) : AvailabilityRepository {
    override suspend fun check() = transport.execute { api.ready() }.toDomain { it.status == "ready" }
}
