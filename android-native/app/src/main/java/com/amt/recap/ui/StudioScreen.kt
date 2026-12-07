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
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.amt.recap.data.ProjectDao
import com.amt.recap.data.ProjectEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StudioScreen(
    project: ProjectEntity,
    projectDao: ProjectDao,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isImporting by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var durationMs by remember(project.sourceVideoUri) { mutableLongStateOf(0L) }
    val videoFile = remember(project.sourceVideoUri) {
        project.sourceVideoUri?.let(::File)?.takeIf { it.exists() }
    }
    val player = remember(videoFile?.absolutePath) {
        videoFile?.let {
            ExoPlayer.Builder(context).build().apply {
                setMediaItem(MediaItem.fromUri(Uri.fromFile(it)))
                prepare()
                playWhenReady = false
            }
        }
    }

    DisposableEffect(player) {
        onDispose { player?.release() }
    }

    val picker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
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
                            .lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]"), "")
                            .ifBlank { "mp4" }
                        val projectDir = File(context.filesDir, "projects/${project.id}").apply { mkdirs() }
                        val destination = File(projectDir, "source.$extension")
                        resolver.openInputStream(uri)?.use { input ->
                            destination.outputStream().use { output -> input.copyTo(output) }
                        } ?: error("ဖိုင်ကို ဖတ်လို့မရပါ")
                        val retriever = MediaMetadataRetriever()
                        val duration = try {
                            retriever.setDataSource(destination.absolutePath)
                            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                                ?.toLongOrNull() ?: 0L
                        } finally {
                            retriever.release()
                        }
                        destination.absolutePath to duration
                    }
                    projectDao.update(project.copy(
                        sourceVideoUri = result.first,
                        workflowStage = "VIDEO_IMPORTED",
                        updatedAt = System.currentTimeMillis()
                    ))
                    durationMs = result.second
                    message = "Video ကို ဒီဖုန်းထဲမှာ သိမ်းပြီးပါပြီ။"
                } catch (error: Exception) {
                    message = error.message ?: "Video import မအောင်မြင်ပါ"
                } finally {
                    isImporting = false
                }
            }
        }
    }

    Scaffold(
        containerColor = Color(0xFF0B0D12),
        topBar = {
            TopAppBar(
                title = { Text(project.name) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, contentDescription = "Back")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color(0xFF0B0D12),
                    titleContentColor = Color.White,
                    navigationIconContentColor = Color.White
                )
            )
        }
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState())
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("VIDEO SOURCE", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
            if (player != null) {
                AndroidView(
                    factory = { viewContext ->
                        PlayerView(viewContext).apply {
                            this.player = player
                            useController = true
                        }
                    },
                    update = { it.player = player },
                    modifier = Modifier.fillMaxWidth().height(230.dp)
                )
                Text(project.sourceVideoUri?.let { File(it).name } ?: "", color = Color.White)
                if (durationMs > 0) {
                    Text("Duration: ${durationMs / 60000}m ${(durationMs / 1000) % 60}s", color = Color.LightGray)
                }
            } else {
                Surface(
                    modifier = Modifier.fillMaxWidth().height(210.dp),
                    color = Color(0xFF151923),
                    shape = MaterialTheme.shapes.large
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Icon(Icons.Default.Movie, null, tint = Color(0xFF9299A8), modifier = Modifier.size(52.dp))
                        Spacer(Modifier.height(8.dp))
                        Text("No video selected", color = Color.White)
                        Text("Import a video to start your project.", color = Color(0xFF9299A8))
                    }
                }
            }

            Button(
                onClick = { picker.launch(arrayOf("video/*")) },
                enabled = !isImporting,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (isImporting) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("Importing video…")
                } else {
                    Icon(Icons.Default.CloudUpload, null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (videoFile == null) "Import video" else "Replace video")
                }
            }
            message?.let { Text(it, color = Color(0xFF70E0C0)) }

            HorizontalDivider(color = Color(0xFF29303D))
            Text("WORKFLOW", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
            WorkflowStep("01", "Video import", videoFile != null, "Select a source video from device storage")
            WorkflowStep("02", "Dialogue splitting", false, "Coming next")
            WorkflowStep("03", "Transcription & translation", false, "Gemini / AssemblyAI integration")
            WorkflowStep("04", "Myanmar voice generation", false, "Edge TTS integration")
            WorkflowStep("05", "Sync & render", false, "Subtitles, BGM, logo and final export")
        }
    }
}

@Composable
private fun WorkflowStep(number: String, title: String, complete: Boolean, detail: String) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF151923))) {
        Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(number, color = Color(0xFF70E0C0), style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, color = Color.White)
                Text(detail, color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
            }
            if (complete) Text("READY", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelSmall)
        }
    }
}
