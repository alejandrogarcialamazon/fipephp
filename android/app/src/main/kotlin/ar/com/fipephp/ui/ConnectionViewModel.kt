package ar.com.fipephp.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import ar.com.fipephp.core.domain.AppResult
import ar.com.fipephp.core.domain.AvailabilityRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

enum class ConnectionState { IDLE, CHECKING, AVAILABLE, UNAVAILABLE }
class ConnectionViewModel(private val checker: AvailabilityRepository) : ViewModel() {
    private val mutableState = MutableStateFlow(ConnectionState.IDLE)
    val state = mutableState.asStateFlow()
    fun check() {
        if (mutableState.value == ConnectionState.CHECKING) return
        mutableState.value = ConnectionState.CHECKING
        viewModelScope.launch {
            val result = checker.check()
            mutableState.value = if (result is AppResult.Success && result.value) ConnectionState.AVAILABLE else ConnectionState.UNAVAILABLE
        }
    }
    class Factory(private val checker: AvailabilityRepository) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(ConnectionViewModel::class.java))
            @Suppress("UNCHECKED_CAST") return ConnectionViewModel(checker) as T
        }
    }
}
