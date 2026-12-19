package ar.com.fipephp.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.presentation.*
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

class FinanceViewModel(repository: FinanceRepository, auth: StateFlow<AuthState>) : ViewModel() {
    private val controller = FinanceController(repository, viewModelScope)
    val state = controller.state
    init {
        viewModelScope.launch {
            auth.collect { status ->
                if (status is AuthState.Profile) controller.activate(status.user)
                else controller.suspendSession(forget = status != AuthState.Checking)
            }
        }
    }
    fun tab(tab: FinanceTab) = controller.tab(tab)
    fun apply(from: String, to: String, currency: MoneyCurrency, kind: EntryKind?, account: String?, category: String?) =
        controller.apply(from, to, currency, kind, account, category)
    fun refresh() = controller.refresh()
    fun next() = controller.next()
    fun previous() = controller.previous()
    class Factory(private val repository: FinanceRepository, private val auth: StateFlow<AuthState>) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(FinanceViewModel::class.java))
            @Suppress("UNCHECKED_CAST") return FinanceViewModel(repository, auth) as T
        }
    }
}
