package ar.com.fipephp

import android.app.Application
import ar.com.fipephp.core.data.RemoteSessionRepository
import ar.com.fipephp.core.data.RemoteFinanceRepository
import ar.com.fipephp.core.data.RemoteAvailabilityRepository
import ar.com.fipephp.core.network.ApiClient
import ar.com.fipephp.core.network.ApiEndpoint
import ar.com.fipephp.core.network.ApiTransport
import ar.com.fipephp.core.session.SessionCoordinator
import ar.com.fipephp.data.EncryptedSessionStore

class FipeApplication : Application() {
    val container by lazy { AppContainer(this) }
}
class AppContainer(application: Application) {
    val endpoint = ApiEndpoint(BuildConfig.API_BASE_URL, allowDevelopmentHttp = BuildConfig.DEBUG)
    val sessions = SessionCoordinator(EncryptedSessionStore(application, endpoint.scope), endpoint.scope)
    val client = ApiClient(endpoint, sessions)
    val transport = ApiTransport()
    val sessionRepository = RemoteSessionRepository(client.service, sessions, transport)
    val financeRepository = RemoteFinanceRepository(client.service, sessions, transport)
    val connectionChecker = RemoteAvailabilityRepository(client.service, transport)
}
