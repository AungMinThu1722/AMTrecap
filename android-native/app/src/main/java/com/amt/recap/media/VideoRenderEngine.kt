package com.amt.recap.media

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.amt.recap.data.DialoguePartEntity
import java.io.File
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * First-stage local render: keep the source video track, remove its original audio,
 * and mix each current Burmese MP3 at its cue's timeline start.
 */
@OptIn(UnstableApi::class)
object VideoRenderEngine {
    suspend fun renderDubbedVideo(
        context: Context,
        sourceVideo: File,
        parts: List<DialoguePartEntity>,
        outputFile: File,
        voice: String,
        rate: Float
    ) {
        require(sourceVideo.isFile) { "Source video file is missing." }
        val audioParts = parts.filter { part ->
            !part.audioFilePath.isNullOrBlank() &&
                part.audioFilePath?.let(::File)?.isFile == true &&
                (part.audioDurationMs ?: 0L) > 0L &&
                part.translatedText.isNotBlank() &&
                part.audioRequestHash == audioRequestHash(part.translatedText, voice, rate)
        }.sortedBy { it.startSeconds }
        require(audioParts.isNotEmpty()) { "No generated Burmese MP3 files are available to render." }

        val retriever = MediaMetadataRetriever()
        val videoDurationMs = try {
            retriever.setDataSource(sourceVideo.absolutePath)
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                ?: error("Could not read source video duration.")
        } finally {
            retriever.release()
        }
        require(videoDurationMs > 0L) { "Source video duration is invalid." }

        val videoItem = EditedMediaItem.Builder(
            MediaItem.fromUri(Uri.fromFile(sourceVideo))
        ).setRemoveAudio(true).build()
        val videoSequence = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_VIDEO))
            .addItem(videoItem)
            .build()

        val audioSequences = audioParts.mapNotNull { part ->
            val startMs = (part.startSeconds * 1000.0).toLong().coerceAtLeast(0L)
            if (startMs >= videoDurationMs) return@mapNotNull null
            val remainingMs = videoDurationMs - startMs
            val audioDurationMs = part.audioDurationMs ?: return@mapNotNull null
            val audioFile = File(part.audioFilePath ?: return@mapNotNull null)
            val mediaItemBuilder = MediaItem.Builder().setUri(Uri.fromFile(audioFile))
            if (audioDurationMs > remainingMs) {
                mediaItemBuilder.setClippingConfiguration(
                    MediaItem.ClippingConfiguration.Builder()
                        .setEndPositionMs(remainingMs)
                        .build()
                )
            }
            val editedAudio = EditedMediaItem.Builder(mediaItemBuilder.build()).build()
            val sequenceBuilder = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
            if (startMs > 0L) {
                // An initial audio gap must explicitly create a silent audio track.
                sequenceBuilder.experimentalSetForceAudioTrack(true)
                sequenceBuilder.addGap(startMs * 1_000L)
            }
            sequenceBuilder.addItem(editedAudio)
            sequenceBuilder.build()
        }
        require(audioSequences.isNotEmpty()) { "No audio cues fall within the source video timeline." }

        val composition = Composition.Builder(listOf(videoSequence) + audioSequences).build()
        outputFile.parentFile?.mkdirs()
        if (outputFile.exists()) outputFile.delete()

        suspendCancellableCoroutine<Unit> { continuation ->
            val transformer = Transformer.Builder(context.applicationContext)
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                        if (continuation.isActive) continuation.resume(Unit)
                    }

                    override fun onError(
                        composition: Composition,
                        exportResult: ExportResult,
                        exportException: ExportException
                    ) {
                        if (continuation.isActive) continuation.resumeWithException(exportException)
                    }
                })
                .build()

            continuation.invokeOnCancellation { transformer.cancel() }
            try {
                transformer.start(composition, outputFile.absolutePath)
            } catch (error: Exception) {
                if (continuation.isActive) continuation.resumeWithException(error)
            }
        }

        check(outputFile.isFile && outputFile.length() > 0L) {
            "Video export completed without producing a valid MP4 file."
        }
    }
}

private fun audioRequestHash(text: String, voice: String, rate: Float): String {
    val payload = "${voice.length}:$voice:${rate.toString()}:${text.length}:$text"
    return MessageDigest.getInstance("SHA-256")
        .digest(payload.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}
