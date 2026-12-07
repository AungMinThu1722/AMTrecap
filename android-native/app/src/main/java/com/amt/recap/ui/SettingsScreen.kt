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
import java.util.Locale

private data class BurmeseVoice(val id: String, val label: String)

private val burmeseVoices = listOf(
    BurmeseVoice("my-MM-ThihaNeural", "Thiha — အမျိုးသားအသံ"),
    BurmeseVoice("my-MM-NilarNeural", "Nilar — အမျိုးသမီးအသံ")
)

@Composable
fun SettingsScreen(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("amtrecap_settings", android.content.Context.MODE_PRIVATE) }
    var gemini by remember { mutableStateOf("") }
    var assembly by remember { mutableStateOf("") }
    var hasGemini by remember { mutableStateOf(ApiKeyStore.has(context, "gemini")) }
    var hasAssembly by remember { mutableStateOf(ApiKeyStore.has(context, "assemblyai")) }
    var message by remember { mutableStateOf<String?>(null) }
    var gatewayEndpoint by remember { mutableStateOf(preferences.getString("edge_gateway_endpoint", "") ?: "") }
    var gatewayApiKey by remember { mutableStateOf("") }
    var hasGatewayApiKey by remember { mutableStateOf(ApiKeyStore.has(context, "edge_gateway")) }
    var selectedVoice by remember {
        mutableStateOf(preferences.getString("edge_voice", burmeseVoices.first().id) ?: burmeseVoices.first().id)
    }
    var speechRate by remember {
        mutableFloatStateOf(preferences.getFloat("edge_rate", 1.0f).coerceIn(0.75f, 1.25f))
    }
    var voiceMenuExpanded by remember { mutableStateOf(false) }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("VOICE CONFIGURATION", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
        Text("Burmese voice", color = Color.White, style = MaterialTheme.typography.headlineMedium)
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF151923))) {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Edge TTS", color = Color.White, style = MaterialTheme.typography.titleMedium)
                Text("Voice preference", color = Color(0xFF9299A8))
                Box {
                    OutlinedButton(onClick = { voiceMenuExpanded = true }, modifier = Modifier.fillMaxWidth()) {
                        Text(burmeseVoices.firstOrNull { it.id == selectedVoice }?.label ?: selectedVoice)
                    }
                    DropdownMenu(expanded = voiceMenuExpanded, onDismissRequest = { voiceMenuExpanded = false }) {
                        burmeseVoices.forEach { voice ->
                            DropdownMenuItem(
                                text = { Text(voice.label) },
                                onClick = {
                                    selectedVoice = voice.id
                                    preferences.edit().putString("edge_voice", voice.id).apply()
                                    voiceMenuExpanded = false
                                }
                            )
                        }
                    }
                }
                Text("Speech rate: ${String.format(Locale.US, "%.2f", speechRate)}×", color = Color.White)
                Slider(
                    value = speechRate,
                    onValueChange = { speechRate = it },
                    onValueChangeFinished = { preferences.edit().putFloat("edge_rate", speechRate).apply() },
                    valueRange = 0.75f..1.25f,
                    steps = 9
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("0.75×", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                    Text("1.00×", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                    Text("1.25×", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                }
                OutlinedTextField(
                    value = gatewayEndpoint,
                    onValueChange = { gatewayEndpoint = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Edge TTS Gateway URL") },
                    placeholder = { Text("https://your-edge-tts-server") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = gatewayApiKey,
                    onValueChange = { gatewayApiKey = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Gateway API Key") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            preferences.edit().putString("edge_gateway_endpoint", gatewayEndpoint.trim().trimEnd('/')).apply()
                            if (gatewayApiKey.isNotBlank()) {
                                ApiKeyStore.save(context, "edge_gateway", gatewayApiKey)
                                hasGatewayApiKey = ApiKeyStore.has(context, "edge_gateway")
                                gatewayApiKey = ""
                            }
                            message = "Edge TTS gateway settings ကို သိမ်းပြီးပါပြီ။"
                        },
                        enabled = (gatewayEndpoint.isBlank() || gatewayEndpoint.startsWith("https://") || gatewayEndpoint.startsWith("http://")) &&
                            (gatewayApiKey.isBlank() || gatewayApiKey.length >= 16)
                    ) { Text("Save voice settings") }
                    TextButton(
                        onClick = {
                            ApiKeyStore.save(context, "edge_gateway", "")
                            hasGatewayApiKey = false
                            message = "Gateway API key ကို ဖယ်ရှားပြီးပါပြီ။"
                        },
                        enabled = hasGatewayApiKey
                    ) { Text("Remove key") }
                }
                Text(
                    if (hasGatewayApiKey) "Gateway API key ကို ဒီဖုန်းမှာ လုံခြုံစွာ သိမ်းထားပါတယ်။"
                    else "Gateway API key မသိမ်းရသေးပါ။",
                    color = if (hasGatewayApiKey) Color(0xFF70E0C0) else Color(0xFFE3B66D),
                    style = MaterialTheme.typography.bodySmall
                )
                Text(
                    "Edge TTS compatible gateway ၏ base URL ကို ထည့်ပါ။ App က /v1/synthesize ကို ခေါ်ပြီး MP3 ကို ဖုန်းထဲသိမ်းပါမယ်။ Gateway URL မထည့်ထားလျှင် အသံထုတ်ခြင်း မလုပ်နိုင်ပါ။",
                    color = Color(0xFFE3B66D),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        HorizontalDivider(color = Color(0xFF29303D))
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