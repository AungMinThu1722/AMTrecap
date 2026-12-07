package com.amt.recap.ui

import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.amt.recap.data.DialoguePartEntity
import com.amt.recap.data.ProjectDao
import com.amt.recap.data.ProjectEntity
import com.amt.recap.media.DialogueSplitEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StudioScreen(project: ProjectEntity, projectDao: ProjectDao, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isImporting by remember { mutableStateOf(false) }
    var isSplitting by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var minSilence by remember { mutableFloatStateOf(0.5f) }
    var maxDuration by remember { mutableFloatStateOf(8f) }
    var parts by remember { mutableStateOf<List<DialoguePartEntity>>(emptyList()) }
    val videoFile = remember(project.sourceVideoUri) {
        project.sourceVideoUri?.let(::File)?.takeIf { it.exists() }
    }
    val player = remember(videoFile?.absolutePath) {
        videoFile?.let { file ->
            ExoPlayer.Builder(context).build().apply {
                setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                prepare()
                playWhenReady = false
            }
        }
    }
    DisposableEffect(player) { onDispose { player?.release() } }

    LaunchedEffect(project.id) {
        projectDao.observeDialogueParts(project.id).collectLatest { parts = it }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) scope.launch {
            isImporting = true
            message = null
            try {
                val result = withContext(Dispatchers.IO) {
                    val resolver = context.contentResolver
                    val displayName = resolver.query(uri, null, null, null, null)?.use { cursor ->
                        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (cursor.moveToFirst() && index >= 0) cursor.getString(index) else null
                    } ?: "source-video.mp4"
                    val extension = displayName.substringAfterLast('.', "mp4")
                        .lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "").ifBlank { "mp4" }
                    val dir = File(context.filesDir, "projects/${project.id}").apply { mkdirs() }
                    val destination = File(dir, "source.$extension")
                    resolver.openInputStream(uri)?.use { input ->
                        destination.outputStream().use { output -> input.copyTo(output) }
                    } ?: error("ဖိုင်ကို ဖတ်လို့မရပါ")
                    val retriever = MediaMetadataRetriever()
                    val duration = try {
                        retriever.setDataSource(destination.absolutePath)
                        retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                    } finally { retriever.release() }
                    destination.absolutePath to duration
                }
                projectDao.update(project.copy(sourceVideoUri = result.first, workflowStage = "VIDEO_IMPORTED", updatedAt = System.currentTimeMillis()))
                projectDao.deleteDialogueParts(project.id)
                message = "Video ကို ဒီဖုန်းထဲမှာ သိမ်းပြီးပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "Video import မအောင်မြင်ပါ"
            } finally { isImporting = false }
        }
    }

    fun runSplit() {
        val file = videoFile
        if (file == null || isSplitting) return
        scope.launch {
            isSplitting = true
            message = "Audio ကို စစ်ဆေးပြီး Dialogue အပိုင်းများ ခွဲနေပါတယ်…"
            try {
                val detected = withContext(Dispatchers.IO) {
                    DialogueSplitEngine.detect(file, minSilence.toDouble(), maxDuration.toDouble(), 0.25)
                }
                val entities = detected.map {
                    DialoguePartEntity(
                        projectId = project.id,
                        partNumber = it.number,
                        startSeconds = it.startSeconds,
                        endSeconds = it.endSeconds,
                        durationSeconds = it.durationSeconds
                    )
                }
                projectDao.deleteDialogueParts(project.id)
                projectDao.insertDialogueParts(entities)
                projectDao.update(project.copy(workflowStage = "DIALOGUE_SPLIT", updatedAt = System.currentTimeMillis()))
                message = "Dialogue အပိုင်း ${detected.size} ခု ခွဲပြီး Local မှာ သိမ်းထားပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "Dialogue splitting မအောင်မြင်ပါ"
            } finally { isSplitting = false }
        }
    }

    Scaffold(
        containerColor = Color(0xFF0B0D12),
        topBar = {
            TopAppBar(
                title = { Text(project.name) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Default.ArrowBack, contentDescription = "Back") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color(0xFF0B0D12), titleContentColor = Color.White, navigationIconContentColor = Color.White)
            )
        }
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text("VIDEO SOURCE", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
            if (player != null) {
                AndroidView(
                    factory = { viewContext -> PlayerView(viewContext).apply { this.player = player; useController = true } },
                    update = { it.player = player },
                    modifier = Modifier.fillMaxWidth().height(220.dp)
                )
                Text(videoFile?.name ?: "", color = Color.White)
            } else {
                Surface(Modifier.fillMaxWidth().height(190.dp), color = Color(0xFF151923), shape = MaterialTheme.shapes.large) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Icon(Icons.Default.Movie, null, tint = Color(0xFF9299A8), modifier = Modifier.size(48.dp))
                        Text("No video selected", color = Color.White)
                        Text("Import a video to start your project.", color = Color(0xFF9299A8))
                    }
                }
            }
            Button(onClick = { picker.launch(arrayOf("video/*")) }, enabled = !isImporting && !isSplitting, modifier = Modifier.fillMaxWidth()) {
                if (isImporting) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                else Icon(Icons.Default.CloudUpload, null)
                Spacer(Modifier.width(8.dp))
                Text(if (videoFile == null) "Import video" else "Replace video")
            }
            message?.let { Text(it, color = Color(0xFF70E0C0), style = MaterialTheme.typography.bodySmall) }

            HorizontalDivider(color = Color(0xFF29303D))
            Text("DIALOGUE SPLITTING", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
            Text("Pause threshold: ${"%.1f".format(minSilence)}s", color = Color.White)
            Slider(value = minSilence, onValueChange = { minSilence = it }, valueRange = 0.3f..2.0f, steps = 16, enabled = videoFile != null && !isSplitting)
            Text("Maximum cue length: ${maxDuration.toInt()}s", color = Color.White)
            Slider(value = maxDuration, onValueChange = { maxDuration = it }, valueRange = 6f..15f, steps = 2, enabled = videoFile != null && !isSplitting)
            Button(onClick = { runSplit() }, enabled = videoFile != null && !isSplitting, modifier = Modifier.fillMaxWidth()) {
                if (isSplitting) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                else Text("Detect Dialogue Splits")
            }
            Text("${parts.size} dialogue cues", color = Color.White, style = MaterialTheme.typography.titleMedium)
            parts.forEach { part ->
                Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF151923))) {
                    Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Dialogue #${part.partNumber}", color = Color.White)
                            Text("${formatTime(part.startSeconds)} – ${formatTime(part.endSeconds)}  ·  ${"%.1f".format(part.durationSeconds)}s", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(onClick = { player?.seekTo((part.startSeconds * 1000).toLong()); player?.play() }) {
                            Text("Preview", color = Color(0xFF70E0C0))
                        }
                    }
                }
            }
            if (parts.isNotEmpty()) {
                Text("Split settings can be adjusted and re-run. Existing cues will be replaced.", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

private fun formatTime(seconds: Double): String {
    val total = seconds.toInt().coerceAtLeast(0)
    return "%02d:%02d".format(total / 60, total % 60)
}
