package ar.com.fipephp.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import ar.com.fipephp.core.domain.SessionRepository
import ar.com.fipephp.core.presentation.AuthController
import ar.com.fipephp.core.presentation.AuthMode

class AuthViewModel(repository: SessionRepository) : ViewModel() {
    private val controller = AuthController(repository, viewModelScope)
    val state = controller.state
    fun onForeground() = controller.onForeground()
    fun retryRestore() = controller.retryRestore()
    fun show(mode: AuthMode) = controller.show(mode)
    fun submit(name: String, email: String, password: String, confirmation: String) =
        controller.submit(name, email, password, confirmation)
    fun logout() = controller.logout()

    class Factory(private val repository: SessionRepository) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(AuthViewModel::class.java))
            @Suppress("UNCHECKED_CAST") return AuthViewModel(repository) as T
        }
    }
}
