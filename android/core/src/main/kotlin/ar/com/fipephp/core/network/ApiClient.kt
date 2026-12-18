package ar.com.fipephp.core.network

import ar.com.fipephp.core.session.BoundSession
import ar.com.fipephp.core.session.SessionCoordinator
import ar.com.fipephp.core.session.SessionStorageException
import java.io.Closeable
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

class ApiEndpoint(raw: String, allowDevelopmentHttp: Boolean = false) {
    val url: HttpUrl = raw.toHttpUrl()
    init {
        require(url.encodedPath == "/api/v1/" && url.query == null && url.fragment == null && url.username.isEmpty() && url.password.isEmpty())
        require(url.isHttps || (allowDevelopmentHttp && url.host in setOf("localhost", "127.0.0.1", "10.0.2.2")))
    }
    val scope: String get() = url.toString()
}
val ApiJson = Json { ignoreUnknownKeys = true; encodeDefaults = false; explicitNulls = true; isLenient = false; coerceInputValues = false }

private class SessionInterceptor(private val endpoint: ApiEndpoint, private val sessions: SessionCoordinator) : Interceptor {
    private val publicPaths = setOf("auth/register", "auth/login", "health/live", "health/ready")
    override fun intercept(chain: Interceptor.Chain): okhttp3.Response {
        val request = chain.request()
        val url = request.url
        if (url.scheme != endpoint.url.scheme || url.host != endpoint.url.host || url.port != endpoint.url.port || !url.encodedPath.startsWith(endpoint.url.encodedPath)) throw IOException("Destino fuera de la API configurada.")
        val public = url.encodedPath.removePrefix(endpoint.url.encodedPath) in publicPaths
        val session = try {
            val binding = request.tag(BoundSession::class.java)
            if (public) null else if (binding != null) binding.session.takeIf(sessions::validBinding) else sessions.active()
        } catch (_: SessionStorageException) { throw IOException("Almacenamiento de sesión no disponible.") }
        val builder = request.newBuilder().removeHeader("Authorization").header("Accept", "application/json").header("Cache-Control", "no-store")
        if (session != null) builder.header("Authorization", "Bearer ${session.token}")
        val response = chain.proceed(builder.build())
        if (response.code == 401 && session != null) {
            try { sessions.reject(session.token) } catch (_: SessionStorageException) { response.close(); throw IOException("No se pudo cerrar la sesión local.") }
        }
        return response
    }
}
class ApiClient(endpoint: ApiEndpoint, sessions: SessionCoordinator) : Closeable {
    init { require(endpoint.scope == sessions.endpoint) { "La sesión pertenece a otra API." } }
    val http: OkHttpClient = OkHttpClient.Builder()
        .addInterceptor(SessionInterceptor(endpoint, sessions))
        .retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).writeTimeout(15, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS)
        .build()
    val service: FipeApi = Retrofit.Builder().baseUrl(endpoint.url).client(http)
        .addConverterFactory(ApiJson.asConverterFactory("application/json".toMediaType())).build().create(FipeApi::class.java)
    override fun close() { http.dispatcher.cancelAll(); http.dispatcher.executorService.shutdown(); http.connectionPool.evictAll() }
}
