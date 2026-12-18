package ar.com.fipephp.ui

import android.os.Bundle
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
import ar.com.fipephp.databinding.ActivityMainBinding
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val viewModel: ConnectionViewModel by viewModels { ConnectionViewModel.Factory((application as FipeApplication).container.connectionChecker) }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        ViewCompat.setAccessibilityHeading(binding.welcomeHeading, true)
        val padding = binding.content.paddingLeft
        ViewCompat.setOnApplyWindowInsetsListener(binding.content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(padding + bars.left, padding + bars.top, padding + bars.right, padding + bars.bottom)
            insets
        }
        binding.checkConnection.setOnClickListener { viewModel.check() }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.state.collect { state ->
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
