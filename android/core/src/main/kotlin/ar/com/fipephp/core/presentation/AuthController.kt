package ar.com.fipephp.core.presentation

import ar.com.fipephp.core.domain.*
import java.time.Clock
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class AuthMode { LOGIN, REGISTER }
enum class AuthMessage {
    NONE, REGISTERED, INVALID_CREDENTIALS, EMAIL_TAKEN, VALIDATION, RATE_LIMITED,
    NETWORK, PROTOCOL, STORAGE, SESSION_ENDED, LOGGED_OUT, LOCAL_LOGOUT_ONLY,
    REGISTRATION_UNCERTAIN
}
data class AuthFeedback(
    val message: AuthMessage = AuthMessage.NONE,
    val fields: Map<String, List<String>> = emptyMap(),
    val retryAfterSeconds: Long? = null
)
sealed interface AuthState {
    data object Checking : AuthState
    data class RestoreUnavailable(val feedback: AuthFeedback) : AuthState
    data class Form(val mode: AuthMode = AuthMode.LOGIN, val busy: Boolean = false,
                    val email: String = "", val feedback: AuthFeedback = AuthFeedback()) : AuthState
    data class Profile(val user: User, val expiresAt: Instant?) : AuthState
}

/** Estado de presentación sin Android; nunca contiene contraseña ni token. Usar en un único dispatcher UI. */
class AuthController(
    private val repository: SessionRepository,
    private val scope: CoroutineScope,
    private val clock: Clock = Clock.systemUTC()
) {
    private val mutableState = MutableStateFlow<AuthState>(AuthState.Checking)
    val state = mutableState.asStateFlow()
    private var operation: Job? = null
    private var expiration: Job? = null
    private var expiresAt: Instant? = null
    private var generation = 0L
    private var hadSession = false
    private var revision: Long? = null

    init {
        scope.launch {
            repository.sessionStatus.collect { status ->
                expiration?.cancel()
                expiresAt = (status as? SessionStatus.Active)?.expiresAt
                when (status) {
                    is SessionStatus.Active -> {
                        hadSession = true
                        val changed = revision != null && revision != status.revision
                        revision = status.revision
                        val profile = mutableState.value as? AuthState.Profile
                        if (profile != null) {
                            if (changed) restore() else mutableState.value = profile.copy(expiresAt = status.expiresAt)
                        }
                        expiration = scope.launch {
                            delay(Duration.between(clock.instant(), status.expiresAt).toMillis().coerceAtLeast(0))
                            if (mutableState.value is AuthState.Profile || mutableState.value == AuthState.Checking) {
                                generation++; operation?.cancel()
                                mutableState.value = AuthState.Form(feedback = AuthFeedback(AuthMessage.SESSION_ENDED))
                            }
                        }
                    }
                    SessionStatus.SignedOut, SessionStatus.Unavailable -> {
                        revision = null
                        if (mutableState.value is AuthState.Profile) {
                            generation++; operation?.cancel()
                            mutableState.value = if (status == SessionStatus.Unavailable)
                                AuthState.RestoreUnavailable(AuthFeedback(AuthMessage.STORAGE))
                            else AuthState.Form(feedback = AuthFeedback(AuthMessage.SESSION_ENDED))
                        }
                    }
                }
            }
        }
        restore()
    }

    fun onForeground() { if (mutableState.value is AuthState.Profile) restore() }
    fun retryRestore() { if (mutableState.value is AuthState.RestoreUnavailable) restore() }
    private fun restore() {
        val ticket = ++generation
        operation?.cancel()
        mutableState.value = AuthState.Checking
        operation = scope.launch {
            val result = repository.currentUser()
            if (ticket != generation) return@launch
            mutableState.value = when (result) {
                is AppResult.Success -> AuthState.Profile(result.value, expiresAt)
                is AppResult.Failure -> if (result.reason == FailureReason.UNAUTHENTICATED)
                    AuthState.Form(feedback = AuthFeedback(if (hadSession) AuthMessage.SESSION_ENDED else AuthMessage.NONE))
                else AuthState.RestoreUnavailable(feedback(result))
            }
        }
    }
    fun show(mode: AuthMode) {
        val previous = mutableState.value as? AuthState.Form ?: return
        if (!previous.busy) mutableState.value = AuthState.Form(mode, email = previous.email)
    }
    fun submit(name: String, email: String, password: String, confirmation: String) {
        val previous = mutableState.value as? AuthState.Form ?: return
        if (previous.busy) return
        val fields = AuthValidation.check(previous.mode, name, email, password, confirmation)
        if (fields.isNotEmpty()) {
            mutableState.value = previous.copy(feedback = AuthFeedback(AuthMessage.VALIDATION, fields))
            return
        }
        val cleanEmail = email.trim()
        val ticket = ++generation
        mutableState.value = previous.copy(busy = true, email = cleanEmail, feedback = AuthFeedback())
        operation = scope.launch {
            val result = if (previous.mode == AuthMode.REGISTER)
                repository.register(Registration(name, cleanEmail, password))
            else repository.login(Credentials(cleanEmail, password))
            if (ticket != generation) return@launch
            mutableState.value = when (result) {
                is AppResult.Success -> if (previous.mode == AuthMode.REGISTER)
                    AuthState.Form(email = cleanEmail, feedback = AuthFeedback(AuthMessage.REGISTERED))
                else AuthState.Profile(result.value, expiresAt)
                is AppResult.Failure -> if (previous.mode == AuthMode.REGISTER &&
                    result.reason in setOf(FailureReason.UNAVAILABLE, FailureReason.PROTOCOL))
                    AuthState.Form(email = cleanEmail, feedback = AuthFeedback(AuthMessage.REGISTRATION_UNCERTAIN))
                else previous.copy(email = cleanEmail, feedback = feedback(result))
            }
        }
    }
    fun logout() {
        val previous = mutableState.value
        if (previous is AuthState.Form && previous.busy) return
        val ticket = ++generation
        operation?.cancel(); expiration?.cancel(); expiresAt = null
        // El perfil desaparece antes de cualquier acceso a disco/red.
        mutableState.value = AuthState.Form(busy = true)
        operation = scope.launch {
            val result = repository.logout()
            if (ticket != generation) return@launch
            mutableState.value = when (result) {
                is AppResult.Success -> AuthState.Form(feedback = AuthFeedback(
                    if (result.value.remoteConfirmed) AuthMessage.LOGGED_OUT else AuthMessage.LOCAL_LOGOUT_ONLY))
                is AppResult.Failure -> if (result.reason == FailureReason.STORAGE)
                    AuthState.RestoreUnavailable(AuthFeedback(AuthMessage.STORAGE))
                else AuthState.Form(feedback = AuthFeedback(AuthMessage.LOCAL_LOGOUT_ONLY))
            }
        }
    }
    private fun feedback(failure: AppResult.Failure): AuthFeedback {
        val message = when (failure.reason) {
            FailureReason.UNAUTHENTICATED -> AuthMessage.INVALID_CREDENTIALS
            FailureReason.VALIDATION -> AuthMessage.VALIDATION
            FailureReason.CONFLICT -> AuthMessage.EMAIL_TAKEN
            FailureReason.RATE_LIMIT -> AuthMessage.RATE_LIMITED
            FailureReason.PROTOCOL -> AuthMessage.PROTOCOL
            FailureReason.STORAGE -> AuthMessage.STORAGE
            FailureReason.SUPERSEDED -> AuthMessage.SESSION_ENDED
            else -> AuthMessage.NETWORK
        }
        return AuthFeedback(message, failure.fields.filterKeys { it in setOf("name", "email", "password") }, failure.retryAfterSeconds)
    }
}

object AuthValidation {
    fun check(mode: AuthMode, name: String, email: String, password: String, confirmation: String): Map<String, List<String>> {
        val errors = mutableMapOf<String, List<String>>()
        fun error(field: String, message: String) { errors[field] = listOf(message) }
        if (mode == AuthMode.REGISTER) {
            val value = name.trim { it.isWhitespace() || Character.isSpaceChar(it) }
            if (value.codePointCount(0, value.length) !in 1..100 || value.any { it.code in 0..31 || it.code == 127 })
                error("name", "Usá entre 1 y 100 caracteres, sin caracteres de control.")
        }
        val address = email.trim()
        // Solo prevalidación: el servidor decide la sintaxis completa, incluidos locales entre comillas.
        val separator = address.lastIndexOf('@')
        if (address.length !in 3..254 || address.any { it.code !in 32..126 } || separator <= 0 || separator == address.lastIndex)
            error("email", "Ingresá un correo válido de hasta 254 caracteres ASCII.")
        val minimum = if (mode == AuthMode.REGISTER) 12 else 1
        if (password.codePointCount(0, password.length) !in minimum..128 || '\u0000' in password)
            error("password", "Usá entre $minimum y 128 caracteres. La contraseña conserva sus espacios.")
        if (mode == AuthMode.REGISTER && password != confirmation)
            error("confirmation", "Las contraseñas no coinciden.")
        return errors
    }
}
