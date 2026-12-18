package ar.com.fipephp.core

import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.presentation.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.*
import kotlin.test.*
import org.junit.Test

private val alex = User("1", "Álex", "alex@example.invalid", "America/Argentina/Buenos_Aires", Instant.EPOCH, Instant.EPOCH)
private class SessionFake : SessionRepository {
    override val sessionStatus = MutableStateFlow<SessionStatus>(SessionStatus.SignedOut)
    var current: suspend () -> AppResult<User> = { AppResult.Failure(FailureReason.UNAUTHENTICATED) }
    var signingIn: suspend (Credentials) -> AppResult<User> = { AppResult.Success(alex) }
    var registering: suspend (Registration) -> AppResult<User> = { AppResult.Success(alex) }
    var signingOut: suspend () -> AppResult<LogoutStatus> = { AppResult.Success(LogoutStatus(true)) }
    var logins = 0; var registrations = 0
    override suspend fun currentUser() = current()
    override suspend fun login(request: Credentials): AppResult<User> { logins++; return signingIn(request) }
    override suspend fun register(request: Registration): AppResult<User> { registrations++; return registering(request) }
    override suspend fun logout() = signingOut()
}

@OptIn(ExperimentalCoroutinesApi::class)
class AuthControllerTest {
    @Test fun registrationValidatesUnicodeAndDoesNotChangePasswords() {
        val emoji = "🌿".repeat(12)
        assertTrue(AuthValidation.check(AuthMode.REGISTER, " Álex ", "a@example.invalid", emoji, emoji).isEmpty())
        assertTrue(AuthValidation.check(AuthMode.REGISTER, "Álex", "\"quoted user\"@example.invalid", emoji, emoji).isEmpty())
        val errors = AuthValidation.check(AuthMode.REGISTER, "\n", "no-email", " 1234567890 ", "1234567890")
        assertEquals(setOf("name", "email", "confirmation"), errors.keys)
        assertTrue(AuthValidation.check(AuthMode.REGISTER, "🌿".repeat(100), "a@example.invalid", emoji, emoji).isEmpty())
        assertTrue(AuthValidation.check(AuthMode.REGISTER, "🌿".repeat(101), "a@example.invalid", emoji, emoji).containsKey("name"))
        assertTrue(AuthValidation.check(AuthMode.LOGIN, "", "a@example.invalid", "x", "").isEmpty())
        assertTrue(AuthValidation.check(AuthMode.LOGIN, "", "a@example.invalid", "x\u0000", "").containsKey("password"))
    }
    @Test fun freshLaunchAndRegistrationRequireExplicitLogin() = runTest {
        val repository = SessionFake().apply { registering = {
            assertEquals(" contraseña larga ", it.password); AppResult.Success(alex)
        } }
        val controller = AuthController(repository, backgroundScope)
        runCurrent(); assertEquals(AuthMessage.NONE, assertIs<AuthState.Form>(controller.state.value).feedback.message)
        controller.show(AuthMode.REGISTER)
        controller.submit("Álex", "alex@example.invalid", " contraseña larga ", " contraseña larga ")
        runCurrent()
        val form = assertIs<AuthState.Form>(controller.state.value)
        assertEquals(AuthMode.LOGIN, form.mode); assertEquals(AuthMessage.REGISTERED, form.feedback.message)
        assertEquals(1, repository.registrations); assertEquals(0, repository.logins)
        assertFalse(form.toString().contains("contraseña"))
    }
    @Test fun invalidInputNeverStartsNetworkAndBusyTapCannotDoubleLogin() = runTest {
        val repository = SessionFake(); val deferred = CompletableDeferred<AppResult<User>>()
        repository.signingIn = { deferred.await() }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        controller.submit("", "invalid", "", ""); runCurrent(); assertEquals(0, repository.logins)
        controller.submit("", "alex@example.invalid", "private password", "")
        controller.submit("", "alex@example.invalid", "private password", "")
        controller.show(AuthMode.REGISTER); runCurrent()
        assertEquals(1, repository.logins); assertTrue(assertIs<AuthState.Form>(controller.state.value).busy)
        deferred.complete(AppResult.Success(alex)); runCurrent(); assertIs<AuthState.Profile>(controller.state.value)
    }
    @Test fun validationConflictUnauthorizedAndRateLimitBecomeUsefulFeedback() = runTest {
        val repository = SessionFake(); val controller = AuthController(repository, backgroundScope); runCurrent()
        val cases = listOf(
            AppResult.Failure(FailureReason.UNAUTHENTICATED) to AuthMessage.INVALID_CREDENTIALS,
            AppResult.Failure(FailureReason.CONFLICT) to AuthMessage.EMAIL_TAKEN,
            AppResult.Failure(FailureReason.RATE_LIMIT, retryAfterSeconds = 90) to AuthMessage.RATE_LIMITED,
            AppResult.Failure(FailureReason.VALIDATION, fields = mapOf("email" to listOf("Correo inválido"), "internal" to listOf("private"))) to AuthMessage.VALIDATION
        )
        for ((failure, expected) in cases) {
            repository.signingIn = { failure }
            controller.submit("", "alex@example.invalid", "private password", ""); runCurrent()
            val form = assertIs<AuthState.Form>(controller.state.value)
            assertEquals(expected, form.feedback.message); assertFalse(form.busy)
            assertFalse(form.feedback.fields.containsKey("internal"))
            if (expected == AuthMessage.RATE_LIMITED) assertEquals(90L, form.feedback.retryAfterSeconds)
        }
    }
    @Test fun uncertainRegistrationOffersLoginWithoutAutomaticallyRetrying() = runTest {
        val repository = SessionFake().apply { registering = { AppResult.Failure(FailureReason.UNAVAILABLE) } }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        controller.show(AuthMode.REGISTER)
        controller.submit("Álex", "alex@example.invalid", "private password", "private password"); runCurrent()
        val form = assertIs<AuthState.Form>(controller.state.value)
        assertEquals(AuthMode.LOGIN, form.mode); assertEquals(AuthMessage.REGISTRATION_UNCERTAIN, form.feedback.message)
        assertEquals(1, repository.registrations); assertEquals(0, repository.logins)
    }
    @Test fun restoreAndForegroundCheckNeverExposeUnverifiedCachedProfile() = runTest {
        val repository = SessionFake().apply { current = { AppResult.Success(alex) } }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        assertIs<AuthState.Profile>(controller.state.value)
        val check = CompletableDeferred<AppResult<User>>(); repository.current = { check.await() }
        controller.onForeground(); assertEquals(AuthState.Checking, controller.state.value)
        check.complete(AppResult.Failure(FailureReason.UNAVAILABLE)); runCurrent()
        assertIs<AuthState.RestoreUnavailable>(controller.state.value)
        repository.current = { AppResult.Success(alex) }; controller.retryRestore(); runCurrent()
        assertIs<AuthState.Profile>(controller.state.value)
    }
    @Test fun revokedSessionClearsProfileWithoutWaitingForAnotherScreen() = runTest {
        val repository = SessionFake().apply {
            current = { AppResult.Success(alex) }
            sessionStatus.value = SessionStatus.Active(Instant.parse("2040-01-01T00:00:00Z"))
        }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        assertIs<AuthState.Profile>(controller.state.value)
        repository.sessionStatus.value = SessionStatus.SignedOut; runCurrent()
        assertEquals(AuthMessage.SESSION_ENDED, assertIs<AuthState.Form>(controller.state.value).feedback.message)
        assertFalse(controller.state.value.toString().contains(alex.name))
    }
    @Test fun expiryHidesProfileAndReturnsToLoginWithVirtualTime() = runTest {
        val start = Instant.parse("2026-12-18T12:00:00Z")
        val virtualClock = object : Clock() {
            override fun getZone(): ZoneId = ZoneId.of("UTC")
            override fun withZone(zone: ZoneId): Clock = this
            override fun instant(): Instant = start.plusMillis(testScheduler.currentTime)
        }
        val repository = SessionFake().apply {
            current = { if (testScheduler.currentTime < 1000) AppResult.Success(alex) else AppResult.Failure(FailureReason.UNAUTHENTICATED) }
            sessionStatus.value = SessionStatus.Active(start.plusSeconds(1))
        }
        val controller = AuthController(repository, backgroundScope, virtualClock); runCurrent()
        assertIs<AuthState.Profile>(controller.state.value)
        advanceTimeBy(1001); runCurrent()
        assertEquals(AuthMessage.SESSION_ENDED, assertIs<AuthState.Form>(controller.state.value).feedback.message)
    }
    @Test fun logoutHidesProfileImmediatelyAndReportsUnconfirmedRemoteRevocation() = runTest {
        val remote = CompletableDeferred<AppResult<LogoutStatus>>()
        val repository = SessionFake().apply { current = { AppResult.Success(alex) }; signingOut = { remote.await() } }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        controller.logout()
        assertTrue(assertIs<AuthState.Form>(controller.state.value).busy)
        assertFalse(controller.state.value.toString().contains(alex.email))
        runCurrent(); remote.complete(AppResult.Failure(FailureReason.UNAVAILABLE)); runCurrent()
        assertEquals(AuthMessage.LOCAL_LOGOUT_ONLY, assertIs<AuthState.Form>(controller.state.value).feedback.message)
    }
    @Test fun storageFailureBlocksSessionRestorationRatherThanShowingAProfile() = runTest {
        val repository = SessionFake().apply { current = { AppResult.Failure(FailureReason.STORAGE) }; signingOut = { AppResult.Failure(FailureReason.STORAGE) } }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        assertEquals(AuthMessage.STORAGE, assertIs<AuthState.RestoreUnavailable>(controller.state.value).feedback.message)
        controller.logout(); runCurrent(); assertIs<AuthState.RestoreUnavailable>(controller.state.value)
    }
    @Test fun lateProfileReadCannotRestoreSessionAfterLogout() = runTest {
        val late = CompletableDeferred<AppResult<User>>()
        val repository = SessionFake().apply { current = { withContext(NonCancellable) { late.await() } } }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        controller.logout(); runCurrent()
        assertEquals(AuthMessage.LOGGED_OUT, assertIs<AuthState.Form>(controller.state.value).feedback.message)
        late.complete(AppResult.Success(alex)); runCurrent()
        assertIs<AuthState.Form>(controller.state.value)
    }

    @Test fun expiryDuringSlowRestorationCannotDisplayItsLateProfile() = runTest {
        val start = Instant.parse("2026-12-18T12:00:00Z")
        val virtualClock = object : Clock() {
            override fun getZone(): ZoneId = ZoneId.of("UTC")
            override fun withZone(zone: ZoneId): Clock = this
            override fun instant(): Instant = start.plusMillis(testScheduler.currentTime)
        }
        val late = CompletableDeferred<AppResult<User>>()
        val repository = SessionFake().apply {
            current = { withContext(NonCancellable) { late.await() } }
            sessionStatus.value = SessionStatus.Active(start.plusSeconds(1))
        }
        val controller = AuthController(repository, backgroundScope, virtualClock); runCurrent()
        assertEquals(AuthState.Checking, controller.state.value)
        advanceTimeBy(1001); runCurrent()
        assertEquals(AuthMessage.SESSION_ENDED, assertIs<AuthState.Form>(controller.state.value).feedback.message)
        late.complete(AppResult.Success(alex)); runCurrent(); assertIs<AuthState.Form>(controller.state.value)
    }

    @Test fun anotherSessionRevisionHidesOldIdentityUntilVerified() = runTest {
        val end = Instant.parse("2040-01-01T00:00:00Z")
        val repository = SessionFake().apply {
            current = { AppResult.Success(alex) }
            sessionStatus.value = SessionStatus.Active(end, 1)
        }
        val controller = AuthController(repository, backgroundScope); runCurrent()
        assertIs<AuthState.Profile>(controller.state.value)
        val nextUser = CompletableDeferred<AppResult<User>>(); repository.current = { nextUser.await() }
        repository.sessionStatus.value = SessionStatus.Active(end, 2); runCurrent()
        assertEquals(AuthState.Checking, controller.state.value)
        nextUser.complete(AppResult.Success(alex.copy(id = "2", name = "Otra persona"))); runCurrent()
        assertEquals("2", assertIs<AuthState.Profile>(controller.state.value).user.id)
    }

}
