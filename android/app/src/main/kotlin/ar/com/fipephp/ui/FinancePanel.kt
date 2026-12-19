package ar.com.fipephp.ui

import android.view.View
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import ar.com.fipephp.R
import ar.com.fipephp.core.domain.*
import ar.com.fipephp.core.presentation.*
import ar.com.fipephp.databinding.ViewFinanceBinding

/** Vista de consulta: hasta 20 filas por página, sin datos financieros persistidos. */
class FinancePanel(private val binding: ViewFinanceBinding, private val model: FinanceViewModel) {
    private val context get() = binding.root.context
    private var catalog: FinanceCatalog? = null
    private var filter: FinanceFilter? = null
    init {
        binding.financeFiltersToggle.setOnClickListener { binding.filterPanel.visible(binding.filterPanel.visibility != View.VISIBLE) }
        binding.financeApply.setOnClickListener {
            model.apply(binding.financeFrom.text.toString(), binding.financeTo.text.toString(),
                MoneyCurrency.entries[binding.financeCurrency.selectedItemPosition.coerceAtLeast(0)],
                EntryKind.entries.getOrNull(binding.financeKind.selectedItemPosition - 1),
                catalog?.accounts?.getOrNull(binding.financeAccount.selectedItemPosition - 1)?.id,
                catalog?.categories?.getOrNull(binding.financeCategory.selectedItemPosition - 1)?.id)
            if (model.state.value.loading) binding.filterPanel.visible(false)
        }
        binding.financeRefresh.setOnClickListener { model.refresh() }
        binding.entriesPrevious.setOnClickListener { model.previous() }
        binding.entriesNext.setOnClickListener { model.next() }
    }
    fun clear() {
        binding.root.visible(false)
        binding.balanceRows.removeAllViews(); binding.categoryRows.removeAllViews(); binding.entryRows.removeAllViews()
        binding.entriesPage.text = ""; binding.financeError.text = ""; binding.financeRange.text = ""
        binding.filterPanel.visible(false)
        binding.financeFrom.text.clear(); binding.financeTo.text.clear()
        binding.financeAccount.adapter = null; binding.financeCategory.adapter = null
        binding.financeCurrency.adapter = null; binding.financeKind.adapter = null
        catalog = null; filter = null
    }
    fun render(state: FinanceState) {
        val activeFilter = state.filter
        if (!state.authorized || activeFilter == null || state.tab == FinanceTab.PROFILE) { clear(); return }
        binding.root.visible(true)
        binding.financeRange.text = context.getString(R.string.finance_range, activeFilter.from, activeFilter.to, activeFilter.currency.name)
        if (state.failure?.reason == FailureReason.VALIDATION) binding.filterPanel.visible(true)
        if (filter == null) {
            binding.financeCurrency.options(MoneyCurrency.entries.map { it.name })
            binding.financeKind.options(listOf(text(R.string.finance_all)) + EntryKind.entries.map(::kind))
        }
        val catalogChanged = catalog != state.catalog
        if (catalogChanged || filter == null) {
            catalog = state.catalog
            binding.financeAccount.options(listOf(text(R.string.finance_all)) + state.catalog?.accounts.orEmpty().map {
                "${it.name} · ${it.currency.name} · #${it.id}${archived(it.archived)}"
            })
            binding.financeCategory.options(listOf(text(R.string.finance_all)) + state.catalog?.categories.orEmpty().map {
                "${kind(it.kind)} · ${it.name} · #${it.id}${archived(it.archived)}"
            })
        }
        if (filter != activeFilter) {
            binding.financeFrom.setText(activeFilter.from.toString()); binding.financeTo.setText(activeFilter.to.toString())
            binding.financeCurrency.setSelection(activeFilter.currency.ordinal)
            binding.financeKind.setSelection(activeFilter.kind?.ordinal?.plus(1) ?: 0)
        }
        if (filter != activeFilter || catalogChanged) {
            binding.financeAccount.setSelection(state.catalog?.accounts?.indexOfFirst { it.id == activeFilter.accountId }?.plus(1)?.coerceAtLeast(0) ?: 0)
            binding.financeCategory.setSelection(state.catalog?.categories?.indexOfFirst { it.id == activeFilter.categoryId }?.plus(1)?.coerceAtLeast(0) ?: 0)
        }
        filter = activeFilter
        binding.financeLoading.visible(state.loading)
        binding.financeError.visible(state.failure != null)
        binding.financeError.text = state.failure?.let(::failure).orEmpty()
        binding.financeFrom.error = state.failure?.fields?.get("from")?.joinToString("\n")
        binding.financeTo.error = state.failure?.fields?.get("to")?.joinToString("\n")
        binding.financeApply.isEnabled = !state.loading && state.catalog != null
        binding.financeRefresh.isEnabled = !state.loading
        binding.summaryPanel.visible(state.tab == FinanceTab.SUMMARY && state.summary != null)
        binding.entriesPanel.visible(state.tab == FinanceTab.ENTRIES && state.entries != null)
        binding.balanceRows.removeAllViews(); binding.categoryRows.removeAllViews(); binding.entryRows.removeAllViews()
        state.summary?.let { summary ->
            if (!summary.hasAccounts) binding.balanceRows.row(text(R.string.finance_no_accounts))
            else listOf(R.string.finance_closing to summary.closing, R.string.finance_opening to summary.opening,
                R.string.finance_income_total to summary.income, R.string.finance_expense_total to summary.expense, R.string.finance_net to summary.net).forEach { (label, amount) ->
                binding.balanceRows.row("${text(label)}\n${MoneyDisplay.format(amount, activeFilter.currency)}", large = label == R.string.finance_closing)
            }
            if (summary.categories.isEmpty()) binding.categoryRows.row(text(R.string.finance_no_categories))
            summary.categories.forEach {
                binding.categoryRows.row("${kind(it.kind)} · ${category(it.categoryId)}\n${MoneyDisplay.format(it.total, activeFilter.currency)}")
            }
        }
        state.entries?.let { page ->
            binding.entriesPage.text = context.getString(R.string.finance_page, page.page, page.total)
            if (page.items.isEmpty()) binding.entryRows.row(text(R.string.finance_no_entries))
            page.items.forEach { item ->
                val route = if (item.kind == EntryKind.TRANSFER)
                    "${account(item.accountId)} → ${account(item.destinationAccountId!!)}"
                else "${account(item.accountId)} · ${category(item.categoryId!!)}"
                val description = item.description.takeIf { it.isNotEmpty() }?.let { "\n$it" }.orEmpty()
                binding.entryRows.row("${item.occurredOn} · ${kind(item.kind)} · #${item.id}\n${MoneyDisplay.format(item.amount, item.currency)}\n$route$description")
            }
        }
        binding.entriesPrevious.isEnabled = !state.loading && state.page > 1
        binding.entriesNext.isEnabled = !state.loading && state.entries?.hasNext == true
    }
    private fun account(id: String) = catalog?.accounts?.find { it.id == id }?.let {
        "${it.name} #${it.id}${archived(it.archived)}"
    } ?: context.getString(R.string.finance_account_fallback, id)
    private fun category(id: String) = catalog?.categories?.find { it.id == id }?.let {
        "${it.name} #${it.id}${archived(it.archived)}"
    } ?: context.getString(R.string.finance_category_fallback, id)
    private fun archived(value: Boolean) = if (value) " (${text(R.string.finance_archived)})" else ""
    private fun kind(value: EntryKind) = text(when (value) {
        EntryKind.INCOME -> R.string.finance_income
        EntryKind.EXPENSE -> R.string.finance_expense
        EntryKind.TRANSFER -> R.string.finance_transfer
    })
    private fun failure(value: AppResult.Failure): String = when (value.reason) {
        FailureReason.UNAUTHENTICATED, FailureReason.SUPERSEDED -> text(R.string.auth_session_ended)
        FailureReason.VALIDATION -> text(R.string.finance_filters_error)
        FailureReason.NOT_FOUND -> text(R.string.finance_not_found)
        FailureReason.PROTOCOL -> text(R.string.auth_protocol)
        FailureReason.STORAGE -> text(R.string.auth_storage)
        FailureReason.RATE_LIMIT -> value.retryAfterSeconds?.let {
            context.resources.getQuantityString(R.plurals.auth_retry_after, if (it == 1L) 1 else 2, it)
        } ?: text(R.string.auth_rate_limited)
        else -> text(R.string.auth_network)
    }
    private fun text(resource: Int) = context.getString(resource)
    private fun Spinner.options(values: List<String>) {
        adapter = ArrayAdapter(context, android.R.layout.simple_spinner_item, values).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
    }
    private fun LinearLayout.row(value: String, large: Boolean = false) {
        addView(TextView(context).apply {
            text = value; textSize = if (large) 24f else 16f
            setTextColor(context.getColor(R.color.forest))
            val space = (12 * resources.displayMetrics.density).toInt()
            setPadding(0, space, 0, space)
        })
    }
    private fun View.visible(show: Boolean) { visibility = if (show) View.VISIBLE else View.GONE }
}
