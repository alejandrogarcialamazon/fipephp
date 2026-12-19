package ar.com.fipephp

import android.view.LayoutInflater
import android.view.View
import android.widget.TextView
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.test.platform.app.InstrumentationRegistry
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.presentation.*
import ar.com.fipephp.databinding.ViewFinanceBinding
import ar.com.fipephp.ui.FinancePanel
import ar.com.fipephp.ui.FinanceViewModel
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.*
import org.junit.Test

class FinancePanelTest {
    private fun fixture(test: (ViewFinanceBinding, FinancePanel, FinanceViewModel) -> Unit) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val auth = MutableStateFlow<AuthState>(AuthState.Profile(User("1", "Prueba", "a@example.invalid", "UTC", Instant.EPOCH, Instant.EPOCH), null))
            val repository = object : FinanceRepository {
                override suspend fun catalog() = AppResult.Success(FinanceCatalog(listOf(AccountRef("1", "Banco", MoneyCurrency.ARS, true)), emptyList()))
                override suspend fun summary(filter: FinanceFilter) = AppResult.Success(BalanceSummary("0.00", "199999999999999999.98", "0.00", "199999999999999999.98", "199999999999999999.98", emptyList()))
                override suspend fun entries(filter: FinanceFilter, page: Int) = AppResult.Success(EntryPage(emptyList(), page, 20, 0))
            }
            val owner = object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() }
            try {
                val model = ViewModelProvider(owner, FinanceViewModel.Factory(repository, auth))[FinanceViewModel::class.java]
                val binding = ViewFinanceBinding.inflate(LayoutInflater.from(context))
                val panel = FinancePanel(binding, model)
                panel.render(model.state.value)
                test(binding, panel, model)
            } finally { owner.viewModelStore.clear() }
        }
    }
    @Test fun balanceShowsExactMoneyAndFiltersStartCollapsed() = fixture { binding, _, _ ->
        assertEquals(View.VISIBLE, binding.summaryPanel.visibility)
        assertEquals(View.GONE, binding.filterPanel.visibility)
        val texts = (0 until binding.balanceRows.childCount).map { (binding.balanceRows.getChildAt(it) as TextView).text.toString() }
        assertTrue(texts.any { it.contains("199.999.999.999.999.999,98") })
        binding.financeFiltersToggle.performClick(); assertEquals(View.VISIBLE, binding.filterPanel.visibility)
    }
    @Test fun emptyHistoryHasNoEnabledPageButtons() = fixture { binding, panel, model ->
        model.tab(FinanceTab.ENTRIES); panel.render(model.state.value)
        assertEquals(View.VISIBLE, binding.entriesPanel.visibility)
        assertEquals(1, binding.entryRows.childCount)
        assertFalse(binding.entriesNext.isEnabled); assertFalse(binding.entriesPrevious.isEnabled)
    }
    @Test fun clearingSessionRemovesAmountsAndReferenceLabels() = fixture { binding, panel, _ ->
        panel.clear()
        assertEquals(View.GONE, binding.root.visibility)
        assertEquals(0, binding.balanceRows.childCount); assertEquals(0, binding.entryRows.childCount)
        assertNull(binding.financeAccount.adapter); assertEquals("", binding.financeFrom.text.toString())
    }
}
