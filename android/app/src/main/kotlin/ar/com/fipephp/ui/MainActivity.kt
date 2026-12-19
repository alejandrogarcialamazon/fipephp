package ar.com.fipephp.ui

import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import ar.com.fipephp.FipeApplication
import ar.com.fipephp.R
import ar.com.fipephp.core.presentation.*
import ar.com.fipephp.databinding.ActivityMainBinding
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val container get() = (application as FipeApplication).container
    private val auth: AuthViewModel by viewModels { AuthViewModel.Factory(container.sessionRepository) }
    private val connection: ConnectionViewModel by viewModels { ConnectionViewModel.Factory(container.connectionChecker) }
    private val finance: FinanceViewModel by viewModels { FinanceViewModel.Factory(container.financeRepository, auth.state) }
    private lateinit var financialPanel: FinancePanel
    private lateinit var binding: ActivityMainBinding
    private var previousState: AuthState? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        enableEdgeToEdge()
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        financialPanel = FinancePanel(binding.finance, finance)
        binding.showSummary.setOnClickListener { finance.tab(FinanceTab.SUMMARY) }
        binding.showEntries.setOnClickListener { finance.tab(FinanceTab.ENTRIES) }
        binding.showProfile.setOnClickListener { finance.tab(FinanceTab.PROFILE) }
        ViewCompat.setAccessibilityHeading(binding.welcomeHeading, true)
        ViewCompat.setAccessibilityHeading(binding.formTitle, true)
        val padding = binding.content.paddingLeft
        ViewCompat.setOnApplyWindowInsetsListener(binding.content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(padding + bars.left, padding + bars.top, padding + bars.right,
                padding + maxOf(bars.bottom, keyboard.bottom))
            insets
        }
        binding.submitAuth.setOnClickListener { submit() }
        binding.switchAuth.setOnClickListener {
            val form = auth.state.value as? AuthState.Form ?: return@setOnClickListener
            clearSecrets()
            auth.show(if (form.mode == AuthMode.LOGIN) AuthMode.REGISTER else AuthMode.LOGIN)
        }
        binding.password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { submit(); true } else false
        }
        binding.confirmation.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { submit(); true } else false
        }
        binding.retryRestore.setOnClickListener { auth.retryRestore() }
        binding.discardSession.setOnClickListener { auth.logout() }
        binding.logout.setOnClickListener { auth.logout() }
        binding.checkConnection.setOnClickListener { connection.check() }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { auth.state.collect(::render) }
                launch { finance.state.collect(::renderFinance) }
                launch {
                    connection.state.collect { state ->
                        binding.checkConnection.isEnabled = state != ConnectionState.CHECKING
                        binding.connectionStatus.setText(when (state) {
                            ConnectionState.IDLE -> R.string.connection_idle
                            ConnectionState.CHECKING -> R.string.connection_checking
                            ConnectionState.AVAILABLE -> R.string.connection_available
                            ConnectionState.UNAVAILABLE -> R.string.connection_unavailable
                        })
                    }
                }
            }
        }
    }
    override fun onStart() {
        super.onStart()
        auth.onForeground()
        render(auth.state.value)
    }
    override fun onStop() {
        clearSecrets()
        clearProfile()
        financialPanel.clear()
        binding.financeNav.visible(false)
        super.onStop()
    }
    private fun submit() {
        auth.submit(binding.name.text.toString(), binding.email.text.toString(),
            binding.password.text.toString(), binding.confirmation.text.toString())
        if ((auth.state.value as? AuthState.Form)?.busy == true) {
            clearSecrets()
            (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                .hideSoftInputFromWindow(binding.root.windowToken, 0)
            binding.root.clearFocus()
        }
    }
    private fun render(state: AuthState) {
        binding.checkingPanel.visible(state is AuthState.Checking)
        binding.restorePanel.visible(state is AuthState.RestoreUnavailable)
        binding.authPanel.visible(state is AuthState.Form)
        binding.profilePanel.visible(state is AuthState.Profile)
        binding.welcomeHeading.setText(if (state is AuthState.Profile) R.string.profile_heading else R.string.welcome_title)
        if (state !is AuthState.Profile) clearProfile()
        if (state !is AuthState.Form || state.busy) clearSecrets()
        val feedback = when (state) {
            is AuthState.Form -> state.feedback
            is AuthState.RestoreUnavailable -> state.feedback
            else -> AuthFeedback()
        }
        binding.notice.text = message(feedback)
        binding.notice.visible(feedback.message != AuthMessage.NONE)
        if (state is AuthState.Form) {
            val registering = state.mode == AuthMode.REGISTER
            binding.nameLabel.visible(registering); binding.name.visible(registering)
            binding.passwordHint.visible(registering)
            binding.confirmationLabel.visible(registering); binding.confirmation.visible(registering)
            binding.formTitle.setText(if (registering) R.string.register_title else R.string.login_title)
            binding.submitAuth.setText(if (state.busy) R.string.auth_busy else if (registering) R.string.register_action else R.string.login_action)
            binding.switchAuth.setText(if (registering) R.string.show_login else R.string.show_register)
            binding.password.imeOptions = if (registering) EditorInfo.IME_ACTION_NEXT else EditorInfo.IME_ACTION_DONE
            listOf(binding.name, binding.email, binding.password, binding.confirmation, binding.submitAuth, binding.switchAuth)
                .forEach { it.isEnabled = !state.busy }
            val previous = previousState as? AuthState.Form
            if (previous == null || previous.mode != state.mode || previous.busy && !state.busy) {
                binding.email.setText(state.email)
                binding.name.text.clear()
                clearSecrets()
            }
            binding.name.error = feedback.fields["name"]?.joinToString("\n")
            binding.email.error = feedback.fields["email"]?.joinToString("\n")
            binding.password.error = feedback.fields["password"]?.joinToString("\n")
            binding.confirmation.error = feedback.fields["confirmation"]?.joinToString("\n")
        }
        if (state is AuthState.Profile) {
            binding.profileName.text = state.user.name
            binding.profileEmail.text = state.user.email
            binding.profileTimezone.text = getString(R.string.profile_timezone, state.user.timezone)
            binding.profileExpiry.text = state.expiresAt?.let {
                val zone = runCatching { ZoneId.of(state.user.timezone) }.getOrDefault(ZoneId.of("UTC"))
                val date = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm z", Locale.forLanguageTag("es-AR")).withZone(zone).format(it)
                getString(R.string.profile_expiry, date)
            }.orEmpty()
            binding.profileExpiry.visible(state.expiresAt != null)
        }
        renderFinance(finance.state.value)
        previousState = state
    }
    private fun renderFinance(state: FinanceState) {
        val profile = auth.state.value as? AuthState.Profile
        binding.financeNav.visible(profile != null)
        binding.profilePanel.visible(profile != null && state.tab == FinanceTab.PROFILE)
        if (profile == null || state.ownerId != profile.user.id) financialPanel.clear()
        else financialPanel.render(state)
        binding.showSummary.isSelected = state.tab == FinanceTab.SUMMARY
        binding.showEntries.isSelected = state.tab == FinanceTab.ENTRIES
        binding.showProfile.isSelected = state.tab == FinanceTab.PROFILE
    }
    private fun clearSecrets() { binding.password.text.clear(); binding.confirmation.text.clear() }
    private fun clearProfile() {
        binding.profilePanel.visible(false)
        binding.profileName.text = ""; binding.profileEmail.text = ""
        binding.profileTimezone.text = ""; binding.profileExpiry.text = ""
    }
    private fun message(feedback: AuthFeedback): String {
        if (feedback.message == AuthMessage.RATE_LIMITED && feedback.retryAfterSeconds != null)
            return resources.getQuantityString(R.plurals.auth_retry_after,
                if (feedback.retryAfterSeconds == 1L) 1 else 2, feedback.retryAfterSeconds)
        val resource = when (feedback.message) {
            AuthMessage.NONE -> return ""
            AuthMessage.REGISTERED -> R.string.auth_registered
            AuthMessage.INVALID_CREDENTIALS -> R.string.auth_invalid_credentials
            AuthMessage.EMAIL_TAKEN -> R.string.auth_email_taken
            AuthMessage.VALIDATION -> R.string.auth_validation
            AuthMessage.RATE_LIMITED -> R.string.auth_rate_limited
            AuthMessage.NETWORK -> R.string.auth_network
            AuthMessage.PROTOCOL -> R.string.auth_protocol
            AuthMessage.STORAGE -> R.string.auth_storage
            AuthMessage.SESSION_ENDED -> R.string.auth_session_ended
            AuthMessage.LOGGED_OUT -> R.string.auth_logged_out
            AuthMessage.LOCAL_LOGOUT_ONLY -> R.string.auth_local_logout
            AuthMessage.REGISTRATION_UNCERTAIN -> R.string.auth_registration_uncertain
        }
        return getString(resource)
    }
    private fun View.visible(show: Boolean) { visibility = if (show) View.VISIBLE else View.GONE }
}
