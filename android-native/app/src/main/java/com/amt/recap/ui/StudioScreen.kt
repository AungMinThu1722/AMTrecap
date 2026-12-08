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
import com.amt.recap.ai.EdgeTtsGateway
import com.amt.recap.ai.AssemblyAiTranscriber
import com.amt.recap.ai.GeminiTranslator
import com.amt.recap.security.ApiKeyStore
import com.amt.recap.data.DialoguePartEntity
import com.amt.recap.data.ProjectDao
import com.amt.recap.data.ProjectEntity
import com.amt.recap.media.DialogueSplitEngine
import com.amt.recap.media.VideoRenderEngine
import androidx.media3.common.util.UnstableApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest
import java.util.Locale

private data class MergeClipSelection(
    val file: File,
    val durationMs: Long,
    val startSeconds: String,
    val endSeconds: String
)

@OptIn(ExperimentalMaterial3Api::class, UnstableApi::class)
@Composable
fun StudioScreen(project: ProjectEntity, projectDao: ProjectDao, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isImporting by remember { mutableStateOf(false) }
    var isSplitting by remember { mutableStateOf(false) }
    var isTranscribing by remember { mutableStateOf(false) }
    var isTranslating by remember { mutableStateOf(false) }
    var isGeneratingAudio by remember { mutableStateOf(false) }
    var isRendering by remember { mutableStateOf(false) }
    var renderedVideoFile by remember { mutableStateOf<File?>(null) }
    var mergeFiles by remember(project.id) { mutableStateOf<List<MergeClipSelection>>(emptyList()) }
    var audioProgress by remember { mutableIntStateOf(0) }
    var message by remember { mutableStateOf<String?>(null) }
    var minSilence by remember { mutableFloatStateOf(0.5f) }
    var maxDuration by remember { mutableFloatStateOf(8f) }
    var parts by remember { mutableStateOf<List<DialoguePartEntity>>(emptyList()) }
    val videoFile = remember(project.sourceVideoUri) {
        project.sourceVideoUri?.let(::File)?.takeIf { it.exists() }
    }
    val preferences = remember { context.getSharedPreferences("amtrecap_settings", android.content.Context.MODE_PRIVATE) }
    var originalAudioVolume by remember { mutableFloatStateOf(preferences.getFloat("render_original_volume", 0.25f).coerceIn(0f, 1f)) }
    var voiceVolume by remember { mutableFloatStateOf(preferences.getFloat("render_voice_volume", 1.0f).coerceIn(0f, 1f)) }
    var bgmVolume by remember { mutableFloatStateOf(preferences.getFloat("render_bgm_volume", 0.12f).coerceIn(0f, 1f)) }
    var bgmLoop by remember { mutableStateOf(preferences.getBoolean("render_bgm_loop", false)) }
    var bgmFade by remember { mutableStateOf(preferences.getBoolean("render_bgm_fade", true)) }
    var logoScale by remember { mutableFloatStateOf(preferences.getFloat("render_logo_scale", 0.18f).coerceIn(0.08f, 0.35f)) }
    var logoPosition by remember { mutableStateOf(preferences.getString("render_logo_position", "Top right") ?: "Top right") }
    var bgmFile by remember(project.id) {
        mutableStateOf(preferences.getString("project_${project.id}_bgm_path", null)?.let(::File)?.takeIf { it.isFile })
    }
    var logoFile by remember(project.id) {
        mutableStateOf(preferences.getString("project_${project.id}_logo_path", null)?.let(::File)?.takeIf { it.isFile })
    }
    val configuredEdgeVoice = preferences.getString("edge_voice", "my-MM-ThihaNeural") ?: "my-MM-ThihaNeural"
    val configuredEdgeRate = preferences.getFloat("edge_rate", 1.0f)
    val audioPlayer = remember { ExoPlayer.Builder(context).build() }
    DisposableEffect(audioPlayer) { onDispose { audioPlayer.release() } }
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

    val subtitleExporter = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/x-subrip")) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val cues = parts.filter { it.translatedText.isNotBlank() || it.sourceText.isNotBlank() }
                val srt = cues.mapIndexed { index, cue ->
                    val line = cue.translatedText.ifBlank { cue.sourceText }.replace("\r", "").replace("\n", " ")
                    (index + 1).toString() + "\n" + formatSrtTimestamp(cue.startSeconds) + " --> " +
                        formatSrtTimestamp(cue.endSeconds) + "\n" + line
                }.joinToString("\n\n") + "\n"
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.bufferedWriter(Charsets.UTF_8)?.use { it.write(srt) }
                        ?: error("SRT ဖိုင်ကို သိမ်းလို့မရပါ။")
                }
                message = "SRT subtitle ကို export လုပ်ပြီးပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "SRT export မအောင်မြင်ပါ။"
            }
        }
    }

    val renderedVideoExporter = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("video/mp4")) { uri: Uri? ->
        val source = renderedVideoFile
        if (uri != null && source != null && source.isFile) scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { output ->
                        source.inputStream().use { input -> input.copyTo(output) }
                    } ?: error("Export destination ကို ဖွင့်လို့မရပါ။")
                }
                message = "Rendered MP4 ကို ရွေးချယ်ထားတဲ့နေရာမှာ သိမ်းပြီးပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "MP4 ကို export မလုပ်နိုင်ပါ။"
            }
        }
    }

    val audioSubtitleExporter = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/x-subrip")) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val cues = parts.filter {
                    it.hasCurrentAudio(configuredEdgeVoice, configuredEdgeRate) &&
                        it.translatedText.isNotBlank()
                }.sortedBy { it.startSeconds }
                if (cues.isEmpty()) error("Audio duration ပါတဲ့ Burmese MP3 မရှိသေးပါ။")
                val srt = cues.mapIndexed { index, cue ->
                    val end = cue.startSeconds + (cue.audioDurationMs ?: 0L) / 1000.0
                    val line = cue.translatedText.replace("\r", "").replace("\n", " ")
                    (index + 1).toString() + "\n" + formatSrtTimestamp(cue.startSeconds) + " --> " +
                        formatSrtTimestamp(end) + "\n" + line
                }.joinToString("\n\n") + "\n"
                val overlaps = cues.zipWithNext().count { (current, next) ->
                    current.startSeconds + (current.audioDurationMs ?: 0L) / 1000.0 > next.startSeconds
                }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.bufferedWriter(Charsets.UTF_8)?.use { it.write(srt) }
                        ?: error("Audio-timed SRT ဖိုင်ကို သိမ်းလို့မရပါ။")
                }
                message = if (overlaps > 0) {
                    "Audio-timed SRT export ပြီးပါပြီ။ Cue $overlaps ခုမှာ နောက် Cue နဲ့ timing overlap ဖြစ်နေပါတယ်။"
                } else {
                    "Audio-timed Burmese SRT ကို export လုပ်ပြီးပါပြီ။"
                }
            } catch (error: Exception) {
                message = error.message ?: "Audio-timed SRT export မအောင်မြင်ပါ။"
            }
        }
    }

    val mergePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isNotEmpty()) scope.launch {
            try {
                val copied = withContext(Dispatchers.IO) {
                    val directory = File(context.filesDir, "projects/${project.id}/merge-input").apply { mkdirs() }
                    uris.mapIndexed { index, uri ->
                        val displayName = context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                            val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            if (cursor.moveToFirst() && nameIndex >= 0) cursor.getString(nameIndex) else null
                        } ?: "clip_${index + 1}.mp4"
                        val extension = displayName.substringAfterLast('.', "mp4").lowercase(Locale.US)
                            .replace(Regex("[^a-z0-9]"), "").take(8).ifBlank { "mp4" }
                        val destination = File(directory, "clip_${(index + 1).toString().padStart(2, '0')}.$extension")
                        context.contentResolver.openInputStream(uri)?.use { input ->
                            destination.outputStream().use { output -> input.copyTo(output) }
                        } ?: error("Clip ${index + 1} ကို ဖတ်လို့မရပါ။")
                        val retriever = MediaMetadataRetriever()
                        val durationMs = try {
                            retriever.setDataSource(destination.absolutePath)
                            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                        } finally {
                            retriever.release()
                        }
                        require(durationMs > 0L) { "Clip ${index + 1} ရဲ့ ကြာချိန်ကို ဖတ်မရပါ။" }
                        MergeClipSelection(
                            file = destination,
                            durationMs = durationMs,
                            startSeconds = "0",
                            endSeconds = String.format(Locale.US, "%.2f", durationMs / 1000.0)
                        )
                    }
                }
                mergeFiles = copied
                message = "Merge လုပ်ရန် Video ${copied.size} ခုကို အစီအစဉ်အတိုင်း ထည့်ထားပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "Merge clips import မအောင်မြင်ပါ။"
            }
        }
    }

    val logoPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val copied = withContext(Dispatchers.IO) {
                    val displayName = context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (cursor.moveToFirst() && index >= 0) cursor.getString(index) else null
                    } ?: "logo.png"
                    val extension = displayName.substringAfterLast('.', "png").lowercase(Locale.US)
                        .replace(Regex("[^a-z0-9]"), "").take(8).ifBlank { "png" }
                    val directory = File(context.filesDir, "projects/${project.id}/assets").apply { mkdirs() }
                    val destination = File(directory, "logo.$extension")
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        destination.outputStream().use { output -> input.copyTo(output) }
                    } ?: error("Logo image ကို ဖတ်လို့မရပါ။")
                    destination
                }
                logoFile = copied
                preferences.edit().putString("project_${project.id}_logo_path", copied.absolutePath).apply()
                message = "Logo image ကို Project ထဲမှာ သိမ်းပြီးပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "Logo image ထည့်မရပါ။"
            }
        }
    }

    val bgmPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val copied = withContext(Dispatchers.IO) {
                    val displayName = context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (cursor.moveToFirst() && index >= 0) cursor.getString(index) else null
                    } ?: "background-audio.mp3"
                    val extension = displayName.substringAfterLast('.', "mp3").lowercase(Locale.US)
                        .replace(Regex("[^a-z0-9]"), "").take(8).ifBlank { "mp3" }
                    val directory = File(context.filesDir, "projects/${project.id}/audio").apply { mkdirs() }
                    val destination = File(directory, "background_music.$extension")
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        destination.outputStream().use { output -> input.copyTo(output) }
                    } ?: error("BGM ဖိုင်ကို ဖတ်လို့မရပါ။")
                    destination
                }
                bgmFile = copied
                preferences.edit().putString("project_${project.id}_bgm_path", copied.absolutePath).apply()
                message = "BGM ဖိုင်ကို Project ထဲမှာ သိမ်းပြီးပါပြီ။"
            } catch (error: Exception) {
                message = error.message ?: "BGM ဖိုင်ကို ထည့်မရပါ။"
            }
        }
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
            if (parts.isNotEmpty()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            val file = videoFile ?: return@OutlinedButton
                            val key = ApiKeyStore.get(context, "assemblyai")
                            if (key.isNullOrBlank()) {
                                message = "Settings မှာ AssemblyAI API Key အရင်ထည့်ပါ။"
                            } else if (!isTranscribing) scope.launch {
                                isTranscribing = true
                                message = "Chinese dialogue ကို transcription လုပ်နေပါတယ်။"
                                try {
                                    val cues = parts
                                    val words = withContext(Dispatchers.IO) {
                                        AssemblyAiTranscriber.transcribeChineseVideo(key, file)
                                    }
                                    if (words.isEmpty()) error("Transcription မှာ စာသားမတွေ့ပါ။")
                                    val updated = cues.map { cue ->
                                        val text = if (words.size == 1 && words.first().startSeconds == words.first().endSeconds) {
                                            if (cue.partNumber == cues.first().partNumber) words.first().text else ""
                                        } else {
                                            words.filter { it.endSeconds > cue.startSeconds && it.startSeconds < cue.endSeconds }
                                                .joinToString("") { it.text }
                                        }
                                        cue.copy(sourceText = text)
                                    }
                                    updated.forEach { projectDao.updateDialoguePart(it) }
                                    message = "Chinese transcription ပြီးပါပြီ။ ${updated.count { it.sourceText.isNotBlank() }} ခု dialogue cue တွင် စာသားထည့်ပြီးပါပြီ။"
                                } catch (error: Exception) {
                                    message = error.message ?: "Transcription မအောင်မြင်ပါ။"
                                } finally { isTranscribing = false }
                            }
                        },
                        enabled = !isTranscribing && !isTranslating && !isSplitting,
                        modifier = Modifier.weight(1f)
                    ) {
                        if (isTranscribing) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                        else Text("Transcribe")
                    }
                    Button(
                        onClick = {
                            val key = ApiKeyStore.get(context, "gemini")
                            if (key.isNullOrBlank()) {
                                message = "Settings မှာ Gemini API Key အရင်ထည့်ပါ။"
                            } else if (parts.none { it.sourceText.isNotBlank() }) {
                                message = "အရင်ဆုံး Chinese transcription လုပ်ပါ သို့မဟုတ် Original dialogue ကို ဖြည့်ပါ။"
                            } else if (!isTranslating) scope.launch {
                                isTranslating = true
                                message = "Dialogue များကို သဘာဝကျတဲ့ မြန်မာစကားပြောဟန်ဖြင့် ဘာသာပြန်နေပါတယ်။"
                                try {
                                    val cues = parts
                                    val translated = withContext(Dispatchers.IO) {
                                        GeminiTranslator.translateParts(key, cues.filter { it.sourceText.isNotBlank() })
                                    }
                                    val missing = cues.filter { it.sourceText.isNotBlank() && translated[it.partNumber].isNullOrBlank() }
                                    if (missing.isNotEmpty()) error("Gemini response မှာ Part ${missing.joinToString { it.partNumber.toString() }} မပါလာပါ။")
                                    cues.forEach { cue ->
                                        translated[cue.partNumber]?.let { text ->
                                            projectDao.updateDialoguePart(cue.copy(translatedText = text))
                                        }
                                    }
                                    message = "မြန်မာဘာသာပြန်ပြီးပါပြီ။ Dialogue Editor မှာ စစ်ဆေးပြင်ဆင်နိုင်ပါတယ်။"
                                } catch (error: Exception) {
                                    message = error.message ?: "ဘာသာပြန်ခြင်း မအောင်မြင်ပါ။"
                                } finally { isTranslating = false }
                            }
                        },
                        enabled = !isTranscribing && !isTranslating && !isSplitting,
                        modifier = Modifier.weight(1f)
                    ) {
                        if (isTranslating) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                        else Text("Translate")
                    }
                }
                Text("AssemblyAI transcription and Gemini translation use your saved API keys. Check provider pricing before running.", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
            }
            if (parts.isNotEmpty()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = { subtitleExporter.launch(project.name.replace(Regex("[^A-Za-z0-9._-]"), "_") + ".srt") },
                        modifier = Modifier.weight(1f)
                    ) { Text("Export Burmese SRT") }
                    OutlinedButton(
                        onClick = { audioSubtitleExporter.launch(project.name.replace(Regex("[^A-Za-z0-9._-]"), "_") + "_audio_timed.srt") },
                        enabled = parts.any {
                            it.hasCurrentAudio(configuredEdgeVoice, configuredEdgeRate) &&
                                it.translatedText.isNotBlank()
                        },
                        modifier = Modifier.weight(1f)
                    ) { Text("Audio-timed SRT") }
                }
                Text(
                    "Audio-timed SRT uses each generated MP3 duration from its cue start. Longer speech may overlap the next cue; the export reports the overlap count.",
                    color = Color(0xFF9299A8),
                    style = MaterialTheme.typography.bodySmall
                )
                val translatedParts = parts.filter { it.translatedText.isNotBlank() }
                Button(
                    onClick = {
                        val endpoint = preferences.getString("edge_gateway_endpoint", "").orEmpty()
                        if (endpoint.isBlank()) {
                            message = "Settings ထဲမှာ Edge TTS Gateway URL အရင်ထည့်ပါ။"
                        } else if (ApiKeyStore.get(context, "edge_gateway").isNullOrBlank()) {
                            message = "Settings ထဲမှာ Gateway API Key အရင်သိမ်းပါ။"
                        } else if (translatedParts.isEmpty()) {
                            message = "အသံထုတ်ရန် မြန်မာဘာသာပြန်စာသား မရှိသေးပါ။"
                        } else if (!isGeneratingAudio) scope.launch {
                            isGeneratingAudio = true
                            audioProgress = 0
                            try {
                                val voice = configuredEdgeVoice
                                val rate = configuredEdgeRate
                                val gatewayApiKey = ApiKeyStore.get(context, "edge_gateway")
                                    ?: error("Gateway API Key မရှိပါ။")
                                translatedParts.forEachIndexed { index, cue ->
                                    val expectedRequestHash = createAudioRequestHash(cue.translatedText, voice, rate)
                                    val existingAudio = cue.audioFilePath?.let(::File)
                                    if (existingAudio != null && existingAudio.exists() &&
                                        (cue.audioDurationMs ?: 0L) > 0L &&
                                        cue.audioRequestHash == expectedRequestHash
                                    ) {
                                        audioProgress = index + 1
                                        return@forEachIndexed
                                    }
                                    val destination = File(context.filesDir, "projects/${project.id}/audio/part_${cue.partNumber.toString().padStart(4, '0')}.mp3")
                                    val durationMs = withContext(Dispatchers.IO) {
                                        EdgeTtsGateway.synthesizeToFile(endpoint, cue.translatedText, voice, rate, destination, gatewayApiKey)
                                        val retriever = MediaMetadataRetriever()
                                        try {
                                            retriever.setDataSource(destination.absolutePath)
                                            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                                                ?: error("Part ${cue.partNumber} MP3 duration ကို ဖတ်မရပါ။")
                                        } finally {
                                            retriever.release()
                                        }
                                    }
                                    projectDao.updateDialoguePart(cue.copy(
                                        audioFilePath = destination.absolutePath,
                                        audioDurationMs = durationMs,
                                        audioRequestHash = expectedRequestHash
                                    ))
                                    audioProgress = index + 1
                                }
                                message = "MP3 အသံဖိုင် ${translatedParts.size} ခုကို Local မှာ သိမ်းပြီးပါပြီ။"
                            } catch (error: Exception) {
                                message = error.message ?: "Edge TTS အသံထုတ်ခြင်း မအောင်မြင်ပါ။"
                            } finally { isGeneratingAudio = false }
                        }
                    },
                    enabled = !isGeneratingAudio && !isTranscribing && !isTranslating && !isSplitting,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (isGeneratingAudio) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text(if (isGeneratingAudio) "Generating MP3 $audioProgress / ${translatedParts.size}" else "Generate Burmese MP3 (${translatedParts.size} parts)")
                }
                Text("${parts.count { it.hasCurrentAudio(configuredEdgeVoice, configuredEdgeRate) }} / ${parts.size} parts have current audio for the selected text, voice and rate", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                HorizontalDivider(color = Color(0xFF29303D))
                Text("AUDIO MIX", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
                Text("Original video audio: ${(originalAudioVolume * 100).toInt()}%", color = Color.White)
                Slider(value = originalAudioVolume, onValueChange = {
                    originalAudioVolume = it
                    preferences.edit().putFloat("render_original_volume", it).apply()
                }, valueRange = 0f..1f)
                Text("Burmese voice: ${(voiceVolume * 100).toInt()}%", color = Color.White)
                Slider(value = voiceVolume, onValueChange = {
                    voiceVolume = it
                    preferences.edit().putFloat("render_voice_volume", it).apply()
                }, valueRange = 0f..1f)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = { bgmPicker.launch(arrayOf("audio/*")) }, modifier = Modifier.weight(1f)) {
                        Text(if (bgmFile?.isFile == true) "Change BGM" else "Add BGM")
                    }
                    if (bgmFile?.isFile == true) {
                        TextButton(onClick = {
                            bgmFile = null
                            preferences.edit().remove("project_${project.id}_bgm_path").apply()
                            message = "BGM ကို Project မှ ဖယ်ရှားပြီးပါပြီ။"
                        }) { Text("Remove") }
                    }
                }
                bgmFile?.let { Text("BGM: ${it.name}", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall) }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = { logoPicker.launch(arrayOf("image/*")) }, modifier = Modifier.weight(1f)) {
                        Text(if (logoFile?.isFile == true) "Change logo" else "Add logo")
                    }
                    if (logoFile?.isFile == true) {
                        TextButton(onClick = {
                            logoFile = null
                            preferences.edit().remove("project_${project.id}_logo_path").apply()
                            message = "Logo ကို Project မှ ဖယ်ရှားပြီးပါပြီ။"
                        }) { Text("Remove") }
                    }
                }
                logoFile?.let { Text("Logo: ${it.name}", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall) }
                Text("Logo size: ${(logoScale * 100).toInt()}%", color = Color.White)
                Slider(value = logoScale, onValueChange = {
                    logoScale = it
                    preferences.edit().putFloat("render_logo_scale", it).apply()
                }, valueRange = 0.08f..0.35f, enabled = logoFile?.isFile == true)
                Text("Logo position", color = Color.White)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    listOf("Top left", "Top right", "Bottom left", "Bottom right").forEach { position ->
                        FilterChip(
                            selected = logoPosition == position,
                            onClick = {
                                logoPosition = position
                                preferences.edit().putString("render_logo_position", position).apply()
                            },
                            label = { Text(position, style = MaterialTheme.typography.labelSmall) },
                            enabled = logoFile?.isFile == true
                        )
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = bgmLoop, onCheckedChange = {
                        bgmLoop = it
                        preferences.edit().putBoolean("render_bgm_loop", it).apply()
                    }, enabled = bgmFile?.isFile == true)
                    Text("Loop BGM until video ends", color = Color.White)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = bgmFade, onCheckedChange = {
                        bgmFade = it
                        preferences.edit().putBoolean("render_bgm_fade", it).apply()
                    }, enabled = bgmFile?.isFile == true)
                    Text("BGM fade in / out (2 seconds)", color = Color.White)
                }
                Text("BGM volume: ${(bgmVolume * 100).toInt()}%", color = Color.White)
                Slider(value = bgmVolume, onValueChange = {
                    bgmVolume = it
                    preferences.edit().putFloat("render_bgm_volume", it).apply()
                }, valueRange = 0f..1f, enabled = bgmFile?.isFile == true)
                Text("BGM ဖိုင်တိုပါက ဖိုင်အဆုံးမှာ ရပ်သွားမည်။ Video ထက်ရှည်ပါက Video အဆုံးမှာ ဖြတ်မည်။", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)

                Button(
                    onClick = {
                        val source = videoFile
                        val currentAudio = parts.filter { it.hasCurrentAudio(configuredEdgeVoice, configuredEdgeRate) }
                        if (source == null) {
                            message = "အရင်ဆုံး source video ကို import လုပ်ပါ။"
                        } else if (currentAudio.isEmpty()) {
                            message = "လက်ရှိစာသား၊ voice နဲ့ rate အတွက် ကိုက်ညီတဲ့ MP3 မရှိသေးပါ။"
                        } else if (!isRendering) scope.launch {
                            isRendering = true
                            message = "Dubbed MP4 ကို ဖုန်းပေါ်မှာ render လုပ်နေပါတယ်။ Video အရှည်နဲ့ ဖုန်းစွမ်းဆောင်ရည်ပေါ်မူတည်ပြီး အချိန်ကြာနိုင်ပါတယ်။"
                            try {
                                val safeName = project.name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "AMTrecap" }
                                val destination = File(context.filesDir, "projects/${project.id}/rendered/${safeName}_dubbed.mp4")
                                VideoRenderEngine.renderDubbedVideo(
                                    context, source, currentAudio, destination, configuredEdgeVoice, configuredEdgeRate,
                                    originalAudioVolume, voiceVolume, bgmFile, bgmVolume, logoFile,
                                    bgmLoop, bgmFade, logoScale, logoPosition
                                )
                                renderedVideoFile = destination
                                message = "မြန်မာအသံနဲ့ စာတန်းထိုးပါဝင်တဲ့ Dubbed MP4 render ပြီးပါပြီ။ အပြင်သို့သိမ်းရန် နေရာရွေးပါ။"
                                renderedVideoExporter.launch("${safeName}_dubbed.mp4")
                            } catch (error: Exception) {
                                message = error.message ?: "Video rendering မအောင်မြင်ပါ။"
                            } finally {
                                isRendering = false
                            }
                        }
                    },
                    enabled = !isRendering && !isGeneratingAudio && !isTranscribing && !isTranslating && videoFile != null,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (isRendering) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text("Render dubbed MP4")
                }
                Text(
                    "လက်ရှိကိုက်ညီသော Burmese MP3 များကို cue အချိန်အတိုင်းထည့်ပြီး မြန်မာစာတန်းကို burn-in လုပ်ပေးသည်။ Original audio, Burmese voice နှင့် BGM volume များကို ရောစပ်နိုင်ပြီး BGM loop/fade နှင့် logo overlay ကိုလည်း ထည့်နိုင်သည်။",
                    color = Color(0xFFE3B66D),
                    style = MaterialTheme.typography.bodySmall
                )
            }
            HorizontalDivider(color = Color(0xFF29303D))
            Text("MULTI-CLIP MERGE", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
            OutlinedButton(
                onClick = { mergePicker.launch(arrayOf("video/*")) },
                enabled = !isRendering,
                modifier = Modifier.fillMaxWidth()
            ) { Text(if (mergeFiles.isEmpty()) "Select video clips" else "Replace selected clips") }
            if (mergeFiles.isNotEmpty()) {
                Text("Clip order — use arrows to arrange the final sequence", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                mergeFiles.forEachIndexed { index, clip ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("${index + 1}. ${clip.file.name}", color = Color.White, modifier = Modifier.weight(1f), maxLines = 1)
                            TextButton(onClick = {
                                if (index > 0) mergeFiles = mergeFiles.toMutableList().also {
                                    val item = it.removeAt(index); it.add(index - 1, item)
                                }
                            }, enabled = index > 0 && !isRendering) { Text("↑") }
                            TextButton(onClick = {
                                if (index < mergeFiles.lastIndex) mergeFiles = mergeFiles.toMutableList().also {
                                    val item = it.removeAt(index); it.add(index + 1, item)
                                }
                            }, enabled = index < mergeFiles.lastIndex && !isRendering) { Text("↓") }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = clip.startSeconds,
                                onValueChange = { value ->
                                    val clean = value.filter { it.isDigit() || it == '.' }
                                    mergeFiles = mergeFiles.toMutableList().also { it[index] = clip.copy(startSeconds = clean) }
                                },
                                label = { Text("Start (sec)") },
                                singleLine = true,
                                enabled = !isRendering,
                                modifier = Modifier.weight(1f)
                            )
                            OutlinedTextField(
                                value = clip.endSeconds,
                                onValueChange = { value ->
                                    val clean = value.filter { it.isDigit() || it == '.' }
                                    mergeFiles = mergeFiles.toMutableList().also { it[index] = clip.copy(endSeconds = clean) }
                                },
                                label = { Text("End (sec)") },
                                singleLine = true,
                                enabled = !isRendering,
                                modifier = Modifier.weight(1f)
                            )
                        }
                        Text(
                            "Duration ${formatAudioDuration(clip.durationMs)} · Trim range in seconds",
                            color = Color(0xFF9299A8),
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
                Button(
                    onClick = {
                        if (mergeFiles.size < 2) {
                            message = "Merge လုပ်ရန် Video အနည်းဆုံး ၂ ခု ရွေးပါ။"
                        } else if (!isRendering) scope.launch {
                            isRendering = true
                            message = "Video clips များကို အစီအစဉ်အတိုင်း ပေါင်းစပ်နေပါတယ်။"
                            try {
                                val safeName = project.name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "AMTrecap" }
                                val destination = File(context.filesDir, "projects/${project.id}/rendered/${safeName}_merged.mp4")
                                val segments = mergeFiles.mapIndexed { index, clip ->
                                    val start = clip.startSeconds.toDoubleOrNull()
                                        ?: error("Clip ${index + 1}: Start time ကို မှန်ကန်စွာ ထည့်ပါ။")
                                    val end = clip.endSeconds.toDoubleOrNull()
                                        ?: error("Clip ${index + 1}: End time ကို မှန်ကန်စွာ ထည့်ပါ။")
                                    require(start >= 0.0 && end > start) {
                                        "Clip ${index + 1}: End time သည် Start time ထက် ကြီးရပါမယ်။"
                                    }
                                    require(end * 1000.0 <= clip.durationMs + 500.0) {
                                        "Clip ${index + 1}: End time သည် Video ကြာချိန်ထက် မကျော်ရပါ။"
                                    }
                                    VideoRenderEngine.MergeClip(
                                        file = clip.file,
                                        startMs = (start * 1000.0).toLong(),
                                        endMs = (end * 1000.0).toLong()
                                    )
                                }
                                VideoRenderEngine.mergeVideos(context, segments, destination)
                                renderedVideoFile = destination
                                message = "Video clips ပေါင်းစပ်ပြီးပါပြီ။ အပြင်သို့သိမ်းရန် နေရာရွေးပါ။"
                                renderedVideoExporter.launch("${safeName}_merged.mp4")
                            } catch (error: Exception) {
                                message = error.message ?: "Clip merge မအောင်မြင်ပါ။"
                            } finally { isRendering = false }
                        }
                    },
                    enabled = mergeFiles.size >= 2 && !isRendering,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (isRendering) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text("Merge ${mergeFiles.size} clips")
                }
                TextButton(onClick = { mergeFiles = emptyList() }, enabled = !isRendering) { Text("Clear clip list") }
            }

            if (parts.isNotEmpty()) {
                Text("DIALOGUE EDITOR", color = Color(0xFF70E0C0), style = MaterialTheme.typography.labelLarge)
                Text("Source text, Burmese dubbing and cue timing can be edited independently. Save each part to keep changes locally.", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                parts.forEach { part ->
                    part.audioFilePath?.let { audioPath ->
                        val audioFile = File(audioPath)
                        if (audioFile.exists() && part.hasCurrentAudio(configuredEdgeVoice, configuredEdgeRate)) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text("Part ${part.partNumber} · Audio ${formatAudioDuration(part.audioDurationMs ?: 0L)}", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
                                OutlinedButton(
                                onClick = {
                                    audioPlayer.setMediaItem(MediaItem.fromUri(Uri.fromFile(audioFile)))
                                    audioPlayer.prepare()
                                    audioPlayer.play()
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Play MP3 — Part ${part.partNumber}") }
                            }
                        }
                    }
                    DialogueEditorCard(
                        part = part,
                        onPreview = { player?.seekTo((part.startSeconds * 1000).toLong()); player?.play() },
                        onSave = { edited -> scope.launch { projectDao.updateDialoguePart(edited); message = "Dialogue #${part.partNumber} ကို သိမ်းပြီးပါပြီ။" } }
                    )
                }
            }
            if (parts.isNotEmpty()) {
                Text("Split settings can be adjusted and re-run. Existing cues will be replaced.", color = Color(0xFF9299A8), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

private fun createAudioRequestHash(text: String, voice: String, rate: Float): String {
    val payload = "${voice.length}:$voice:${rate.toString()}:${text.length}:$text"
    return MessageDigest.getInstance("SHA-256")
        .digest(payload.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}

private fun formatAudioDuration(milliseconds: Long): String {
    val totalSeconds = (milliseconds / 1000L).coerceAtLeast(0L)
    return "%02d:%02d.%03d".format(totalSeconds / 60L, totalSeconds % 60L, milliseconds.coerceAtLeast(0L) % 1000L)
}

private fun formatTime(seconds: Double): String {
    val total = seconds.toInt().coerceAtLeast(0)
    return "%02d:%02d".format(total / 60, total % 60)
}

private fun formatSrtTimestamp(seconds: Double): String {
    val millis = (seconds.coerceAtLeast(0.0) * 1000).toLong()
    val hours = millis / 3_600_000
    val minutes = (millis % 3_600_000) / 60_000
    val secs = (millis % 60_000) / 1000
    val remainder = millis % 1000
    return "%02d:%02d:%02d,%03d".format(hours, minutes, secs, remainder)
}

private fun DialoguePartEntity.hasCurrentAudio(voice: String, rate: Float): Boolean {
    val path = audioFilePath ?: return false
    return File(path).isFile &&
        (audioDurationMs ?: 0L) > 0L &&
        translatedText.isNotBlank() &&
        audioRequestHash == createAudioRequestHash(translatedText, voice, rate)
}
