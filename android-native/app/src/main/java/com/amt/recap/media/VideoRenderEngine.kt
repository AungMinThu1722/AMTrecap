package com.amt.recap.media

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.RectF
import android.graphics.Typeface
import android.icu.text.BreakIterator
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.audio.DefaultGainProvider
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.CanvasOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.amt.recap.data.DialoguePartEntity
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine

/**
 * Local dubbed render: preserve the source video, replace its original audio with
 * current Burmese MP3 cues, and burn matching Burmese captions into the video.
 */
@OptIn(UnstableApi::class)
object VideoRenderEngine {
    suspend fun renderDubbedVideo(
        context: Context,
        sourceVideo: File,
        parts: List<DialoguePartEntity>,
        outputFile: File,
        voice: String,
        rate: Float,
        originalAudioVolume: Float = 0.25f,
        voiceVolume: Float = 1.0f,
        bgmFile: File? = null,
        bgmVolume: Float = 0.12f,
        logoFile: File? = null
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

        val subtitleOverlay = BurmeseSubtitleOverlay(audioParts, videoDurationMs * 1_000L)
        val videoOverlays = mutableListOf<TextureOverlay>(subtitleOverlay)
        if (logoFile != null && logoFile.isFile) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(logoFile.absolutePath, bounds)
            var sampleSize = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sampleSize > 512) sampleSize *= 2
            val logoBitmap = BitmapFactory.decodeFile(
                logoFile.absolutePath,
                BitmapFactory.Options().apply { inSampleSize = sampleSize }
            ) ?: error("Could not decode the selected logo image.")
            val logoSettings = StaticOverlaySettings.Builder()
                .setScale(0.18f, 0.18f)
                .setBackgroundFrameAnchor(0.84f, 0.84f)
                .build()
            videoOverlays += BitmapOverlay.createStaticBitmapOverlay(logoBitmap, logoSettings)
        }
        val videoEffects = Effects(
            emptyList(),
            listOf(OverlayEffect(videoOverlays))
        )
        val videoItem = EditedMediaItem.Builder(
            MediaItem.fromUri(Uri.fromFile(sourceVideo))
        )
            .setRemoveAudio(true)
            .setEffects(videoEffects)
            .build()
        val videoSequence = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_VIDEO))
            .addItem(videoItem)
            .build()

        val audioSequences = mutableListOf<EditedMediaItemSequence>()
        val originalAudioRetriever = MediaMetadataRetriever()
        val hasOriginalAudio = try {
            originalAudioRetriever.setDataSource(sourceVideo.absolutePath)
            originalAudioRetriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"
        } finally {
            originalAudioRetriever.release()
        }
        if (hasOriginalAudio && originalAudioVolume > 0f) {
            val originalAudioItem = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(sourceVideo)))
                .setRemoveVideo(true)
                .setEffects(audioGainEffects(originalAudioVolume))
                .build()
            audioSequences += EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
                .addItem(originalAudioItem)
                .build()
        }

        val audioCueSequences = audioParts.mapNotNull { part ->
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
            val editedAudio = EditedMediaItem.Builder(mediaItemBuilder.build())
                .setEffects(audioGainEffects(voiceVolume))
                .build()
            val sequenceBuilder = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
            if (startMs > 0L) {
                // An initial audio gap must explicitly create a silent audio track.
                sequenceBuilder.experimentalSetForceAudioTrack(true)
                sequenceBuilder.addGap(startMs * 1_000L)
            }
            sequenceBuilder.addItem(editedAudio)
            sequenceBuilder.build()
        }
        audioSequences += audioCueSequences
        if (bgmFile != null && bgmFile.isFile && bgmVolume > 0f) {
            val bgmItemBuilder = MediaItem.Builder().setUri(Uri.fromFile(bgmFile))
            val bgmRetriever = MediaMetadataRetriever()
            val bgmDurationMs = try {
                bgmRetriever.setDataSource(bgmFile.absolutePath)
                bgmRetriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
                    ?: error("Could not read BGM duration.")
            } finally {
                bgmRetriever.release()
            }
            if (bgmDurationMs > videoDurationMs) {
                bgmItemBuilder.setClippingConfiguration(
                    MediaItem.ClippingConfiguration.Builder()
                        .setEndPositionMs(videoDurationMs)
                        .build()
                )
            }
            val bgmItem = EditedMediaItem.Builder(bgmItemBuilder.build())
                .setEffects(audioGainEffects(bgmVolume))
                .build()
            audioSequences += EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
                .addItem(bgmItem)
                .build()
        }
        require(audioSequences.isNotEmpty()) { "No audio tracks are available to render." }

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

@OptIn(UnstableApi::class)
private fun audioGainEffects(volume: Float): Effects {
    val gain = volume.coerceIn(0f, 1f)
    return Effects(
        listOf(GainProcessor(DefaultGainProvider.Builder(gain).build())),
        emptyList()
    )
}

/** Timestamp-aware transparent overlay; only the active audio cue is painted per frame. */
@OptIn(UnstableApi::class)
private class BurmeseSubtitleOverlay(
    parts: List<DialoguePartEntity>,
    private val videoDurationUs: Long
) : CanvasOverlay(true) {
    private data class Cue(val startUs: Long, val endUs: Long, val text: String)

    private val cues = parts.mapNotNull { part ->
        val startUs = (part.startSeconds * 1_000_000.0).toLong().coerceAtLeast(0L)
        val durationUs = (part.audioDurationMs ?: 0L).coerceAtLeast(0L) * 1_000L
        val endUs = (startUs + durationUs).coerceAtMost(videoDurationUs)
        part.translatedText.trim().takeIf { it.isNotEmpty() && endUs > startUs }
            ?.let { Cue(startUs, endUs, it) }
    }.sortedBy { it.startUs }

    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = android.graphics.Color.WHITE
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        setShadowLayer(2.5f, 0f, 2f, android.graphics.Color.BLACK)
    }
    private val backgroundPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = android.graphics.Color.argb(190, 0, 0, 0)
        style = Paint.Style.FILL
    }

    override fun onDraw(canvas: Canvas, presentationTimeUs: Long) {
        canvas.drawColor(android.graphics.Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
        val cue = cues.firstOrNull {
            presentationTimeUs >= it.startUs && presentationTimeUs < it.endUs
        } ?: return

        val width = canvas.width.toFloat()
        val height = canvas.height.toFloat()
        if (width <= 0f || height <= 0f) return

        textPaint.textSize = (height * 0.043f).coerceIn(28f, 58f)
        val maxTextWidth = width * 0.86f
        val lines = wrapText(cue.text, textPaint, maxTextWidth)
        if (lines.isEmpty()) return

        val lineHeight = textPaint.textSize * 1.28f
        val horizontalPadding = textPaint.textSize * 0.55f
        val verticalPadding = textPaint.textSize * 0.30f
        val blockHeight = lines.size * lineHeight
        val centerY = height * 0.84f
        val top = centerY - blockHeight / 2f - verticalPadding
        val bottom = centerY + blockHeight / 2f + verticalPadding
        val maxLineWidth = lines.maxOf { textPaint.measureText(it) }
        val left = (width - maxLineWidth) / 2f - horizontalPadding
        val right = (width + maxLineWidth) / 2f + horizontalPadding

        canvas.drawRoundRect(
            RectF(left, top, right, bottom),
            textPaint.textSize * 0.22f,
            textPaint.textSize * 0.22f,
            backgroundPaint
        )
        lines.forEachIndexed { index, line ->
            val baseline = centerY - blockHeight / 2f + (index + 0.82f) * lineHeight
            canvas.drawText(line, width / 2f, baseline, textPaint)
        }
    }

    private fun wrapText(text: String, paint: Paint, maxWidth: Float): List<String> {
        if (text.isBlank()) return emptyList()

        // Burmese text often has no spaces between words. Wrap at Unicode grapheme
        // boundaries so Myanmar combining marks and stacked consonants stay intact.
        val iterator = BreakIterator.getCharacterInstance(Locale("my"))
        iterator.setText(text)
        val graphemes = mutableListOf<String>()
        var start = iterator.first()
        var end = iterator.next()
        while (end != BreakIterator.DONE) {
            graphemes += text.substring(start, end)
            start = end
            end = iterator.next()
        }

        val lines = mutableListOf<String>()
        var line = StringBuilder()
        for (grapheme in graphemes) {
            if (grapheme.isBlank() && line.isEmpty()) continue
            val candidate = line.toString() + grapheme
            if (line.isNotEmpty() && paint.measureText(candidate) > maxWidth) {
                lines += line.toString().trimEnd()
                line = StringBuilder(if (grapheme.isBlank()) "" else grapheme)
            } else {
                line.append(grapheme)
            }
        }
        if (line.isNotEmpty()) lines += line.toString().trimEnd()
        return lines.filter { it.isNotEmpty() }
    }
}

private fun audioRequestHash(text: String, voice: String, rate: Float): String {
    val payload = "${voice.length}:$voice:${rate.toString()}:${text.length}:$text"
    return MessageDigest.getInstance("SHA-256")
        .digest(payload.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}
