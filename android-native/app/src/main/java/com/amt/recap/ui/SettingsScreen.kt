package com.amt.recap.ui
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.amt.recap.security.ApiKeyStore

@Composable
fun SettingsScreen(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var gemini by remember { mutableStateOf("") }
    var assembly by remember { mutableStateOf("") }
    var hasGemini by remember { mutableStateOf(ApiKeyStore.has(context, "gemini")) }
    var hasAssembly by remember { mutableStateOf(ApiKeyStore.has(context, "assemblyai")) }
    var message by remember { mutableStateOf<String?>(null) }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("API CONFIGURATION", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
        Text("Provider keys", color = Color.White, style = MaterialTheme.typography.headlineMedium)
        Text("API keys are encrypted on this device using Android Keystore.", color = Color(0xFF9299A8))
        ProviderKeyCard("Google Gemini", "Gemini API Key", gemini, { gemini = it }, hasGemini,
            { ApiKeyStore.save(context, "gemini", gemini); hasGemini = ApiKeyStore.has(context, "gemini"); gemini = ""; message = "Gemini key saved securely." },
            { ApiKeyStore.save(context, "gemini", ""); hasGemini = false; message = "Gemini key removed." })
        ProviderKeyCard("AssemblyAI", "AssemblyAI API Key", assembly, { assembly = it }, hasAssembly,
            { ApiKeyStore.save(context, "assemblyai", assembly); hasAssembly = ApiKeyStore.has(context, "assemblyai"); assembly = ""; message = "AssemblyAI key saved securely." },
            { ApiKeyStore.save(context, "assemblyai", ""); hasAssembly = false; message = "AssemblyAI key removed." })
        message?.let { Text(it, color = Color(0xFF70E0C0)) }
        Text("Provider requests require internet access and may incur charges under your provider account.", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
    }
}
@Composable
private fun ProviderKeyCard(title: String, label: String, value: String, onValue: (String) -> Unit, saved: Boolean, onSave: () -> Unit, onRemove: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF151923))) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium)
            Text(if (saved) "Key saved on this device" else "No key saved", color = if (saved) Color(0xFF70E0C0) else Color(0xFF9299A8))
            OutlinedTextField(value, onValue, modifier = Modifier.fillMaxWidth(), label = { Text(label) }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onSave, enabled = value.isNotBlank()) { Text("Save key") }
                TextButton(onClick = onRemove, enabled = saved) { Text("Remove") }
            }
        }
    }
}