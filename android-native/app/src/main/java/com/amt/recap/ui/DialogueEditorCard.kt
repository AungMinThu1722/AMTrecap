package com.amt.recap.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.amt.recap.data.DialoguePartEntity

@Composable
internal fun DialogueEditorCard(
    part: DialoguePartEntity,
    onPreview: () -> Unit,
    onSave: (DialoguePartEntity) -> Unit
) {
    var source by remember(part.id, part.sourceText) { mutableStateOf(part.sourceText) }
    var translated by remember(part.id, part.translatedText) { mutableStateOf(part.translatedText) }
    var start by remember(part.id, part.startSeconds) { mutableStateOf(part.startSeconds.toString()) }
    var end by remember(part.id, part.endSeconds) { mutableStateOf(part.endSeconds.toString()) }
    var error by remember(part.id) { mutableStateOf<String?>(null) }

    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF151923)), shape = RoundedCornerShape(18.dp)) {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("PART ${part.partNumber}", color = Color.White, style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = onPreview) { Text("Preview", color = Color(0xFF70E0C0)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = start, onValueChange = { start = it },
                    modifier = Modifier.weight(1f), label = { Text("Start (sec)") }, singleLine = true
                )
                OutlinedTextField(
                    value = end, onValueChange = { end = it },
                    modifier = Modifier.weight(1f), label = { Text("End (sec)") }, singleLine = true
                )
            }
            OutlinedTextField(
                value = source, onValueChange = { source = it },
                modifier = Modifier.fillMaxWidth(), label = { Text("Original dialogue") },
                minLines = 2, maxLines = 5
            )
            OutlinedTextField(
                value = translated, onValueChange = { translated = it },
                modifier = Modifier.fillMaxWidth(), label = { Text("မြန်မာဘာသာပြန် / Dubbing") },
                minLines = 2, maxLines = 6
            )
            error?.let { Text(it, color = Color(0xFFFF8B8B), style = MaterialTheme.typography.bodySmall) }
            Button(
                onClick = {
                    val startValue = start.toDoubleOrNull()
                    val endValue = end.toDoubleOrNull()
                    if (startValue == null || endValue == null || startValue < 0 || endValue <= startValue) {
                        error = "Timestamp မှန်ကန်စွာ ထည့်ပါ။ End time သည် Start time ထက် ကြီးရပါမည်။"
                    } else {
                        error = null
                        onSave(part.copy(
                            startSeconds = startValue,
                            endSeconds = endValue,
                            durationSeconds = endValue - startValue,
                            sourceText = source,
                            translatedText = translated
                        ))
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) { Text("Save dialogue part") }
        }
    }
}
