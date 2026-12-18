package ar.com.fipephp.core.network

import ar.com.fipephp.core.dto.Envelope
import ar.com.fipephp.core.dto.MetaDto
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement
import retrofit2.Response

sealed interface ApiResult<out T> {
    data class Success<T>(val value: T, val meta: MetaDto, val status: Int, val resourceVersion: String?, val replayed: Boolean) : ApiResult<T>
    class HttpFailure(val status: Int, val code: String, val message: String, val fields: Map<String, List<String>>, val retryAfter: Long?, val requestId: String) : ApiResult<Nothing> {
        override fun toString() = "HttpFailure(status=$status, code=$code)"
    }
    data object NetworkFailure : ApiResult<Nothing>
    data object ProtocolFailure : ApiResult<Nothing>
    data object StorageFailure : ApiResult<Nothing>
    data object Superseded : ApiResult<Nothing>
}
internal fun ApiResult<*>.failure(): ApiResult<Nothing> = when (this) {
    is ApiResult.Success -> error("Se esperaba un resultado fallido.")
    is ApiResult.HttpFailure -> this
    ApiResult.NetworkFailure -> ApiResult.NetworkFailure
    ApiResult.ProtocolFailure -> ApiResult.ProtocolFailure
    ApiResult.StorageFailure -> ApiResult.StorageFailure
    ApiResult.Superseded -> ApiResult.Superseded
}
class ApiTransport {
    suspend fun <T : Any> execute(call: suspend () -> Response<Envelope<T>>): ApiResult<T> = try {
        val response = call()
        if (response.isSuccessful) {
            val body = response.body()
            if (body?.data == null || body.error != null || body.meta.requestId.isBlank()) ApiResult.ProtocolFailure
            else ApiResult.Success(body.data, body.meta, response.code(), response.headers()["X-Resource-Version"], response.headers()["Idempotency-Replayed"] == "true")
        } else {
            val body = response.errorBody()?.use { errorBody ->
                val source = errorBody.source()
                source.request(65537)
                if (source.buffer.size > 65536) null else ApiJson.decodeFromString<Envelope<JsonElement>>(source.buffer.readUtf8())
            }
            if (body == null || body.data != null || body.error == null || body.meta.requestId.isBlank()) ApiResult.ProtocolFailure
            else ApiResult.HttpFailure(response.code(), body.error.code, body.error.message, body.error.fields, response.headers()["Retry-After"]?.toLongOrNull()?.takeIf { it >= 0 }, body.meta.requestId)
        }
    } catch (cancelled: CancellationException) { throw cancelled }
    catch (_: SerializationException) { ApiResult.ProtocolFailure }
    catch (_: IllegalArgumentException) { ApiResult.ProtocolFailure }
    catch (_: IOException) { ApiResult.NetworkFailure }
}
