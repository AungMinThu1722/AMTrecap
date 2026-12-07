package com.amt.recap.media

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

data class DetectedPart(
    val number: Int,
    val startSeconds: Double,
    val endSeconds: Double
) {
    val durationSeconds: Double get() = endSeconds - startSeconds
}

/**
 * On-device silence detector. Decodes the video's audio track with Android MediaCodec,
 * measures short PCM windows, then places cuts at pauses and balances long speech runs.
 * No upload, server, or FFmpeg binary is required.
 */
object DialogueSplitEngine {
    private const val WINDOW_SECONDS = 0.10

    fun detect(
        video: File,
        minSilenceSeconds: Double = 0.5,
        maxChunkSeconds: Double = 8.0,
        breathingSeconds: Double = 0.25
    ): List<DetectedPart> {
        require(video.exists() && video.isFile) { "Video ဖိုင်ကို ရှာမတွေ့ပါ" }
        require(minSilenceSeconds in 0.1..5.0) { "Silence ကြာချိန် မမှန်ပါ" }
        require(maxChunkSeconds in 3.0..30.0) { "အပိုင်းအရှည် မမှန်ပါ" }

        val audio = decodeAudioWindows(video)
        if (audio.windows.isEmpty() || audio.duration <= 0.0) {
            throw IllegalStateException("ဒီ Video ထဲမှာ ဖတ်ရှုနိုင်တဲ့ Audio Track မတွေ့ပါ")
        }

        val meanDb = audio.windows.map { it.db }.filter { it > -90.0 }
            .average().takeIf { it.isFinite() } ?: -35.0
        val thresholdDb = max(-48.0, min(-22.0, meanDb - 7.0))
        val silenceRanges = mutableListOf<Pair<Double, Double>>()
        var silenceStart: Double? = null

        audio.windows.forEach { window ->
            if (window.db <= thresholdDb) {
                if (silenceStart == null) silenceStart = window.start
            } else {
                val start = silenceStart
                if (start != null && window.start - start >= minSilenceSeconds) {
                    silenceRanges += start to window.start
                }
                silenceStart = null
            }
        }
        silenceStart?.let { start ->
            if (audio.duration - start >= minSilenceSeconds) {
                silenceRanges += start to audio.duration
            }
        }

        val raw = mutableListOf<Pair<Double, Double>>()
        var cursor = 0.0
        silenceRanges.forEach { (start, end) ->
            val gap = max(0.0, end - start)
            val pad = min(breathingSeconds, gap * 0.4)
            val segmentEnd = min(audio.duration, start + pad)
            if (segmentEnd - cursor >= 1.2) raw += cursor to segmentEnd
            cursor = max(cursor, end - pad)
        }
        if (audio.duration - cursor >= 1.2) raw += cursor to audio.duration
        if (raw.isEmpty()) raw += 0.0 to audio.duration

        val refined = mutableListOf<Pair<Double, Double>>()
        raw.forEach { (start, end) ->
            val length = end - start
            if (length <= maxChunkSeconds * 1.18) {
                refined += start to end
            } else {
                val micro = audio.windows.filter {
                    it.db <= thresholdDb + 4.0 &&
                        it.start > start + 2.0 && it.start < end - 2.0
                }.map { it.start }
                var subStart = start
                while (end - subStart > maxChunkSeconds * 1.18) {
                    val ideal = subStart + maxChunkSeconds * 0.85
                    val candidates = micro.filter {
                        it >= subStart + 3.0 && it <= subStart + maxChunkSeconds * 1.15
                    }
                    if (candidates.isNotEmpty()) {
                        val cut = candidates.minBy { kotlin.math.abs(it - ideal) }
                        refined += subStart to cut
                        subStart = cut
                    } else {
                        val next = micro.firstOrNull { it > subStart + maxChunkSeconds * 1.15 } ?: end
                        val count = max(2, ceil((next - subStart) / maxChunkSeconds).toInt())
                        val step = (next - subStart) / count
                        repeat(count) { index ->
                            val pieceStart = subStart + index * step
                            val pieceEnd = if (index == count - 1) next else subStart + (index + 1) * step
                            refined += pieceStart to pieceEnd
                        }
                        subStart = next
                    }
                }
                if (end - subStart >= 0.8) refined += subStart to end
            }
        }

        val final = mutableListOf<Pair<Double, Double>>()
        refined.forEach { (start, end) ->
            if (final.isNotEmpty() && end - start < 1.8 &&
                end - final.last().first <= maxChunkSeconds * 1.4) {
                final[final.lastIndex] = final.last().first to end
            } else if (end - start >= 0.8) {
                final += start to end
            }
        }
        return final.mapIndexed { index, pair ->
            DetectedPart(index + 1, pair.first.roundTo(2), pair.second.roundTo(2))
        }
    }

    private data class EnergyWindow(val start: Double, val db: Double)
    private data class DecodedAudio(val windows: List<EnergyWindow>, val duration: Double)

    private fun decodeAudioWindows(file: File): DecodedAudio {
        val extractor = MediaExtractor()
        var decoder: MediaCodec? = null
        try {
            extractor.setDataSource(file.absolutePath)
            var track = -1
            var format: MediaFormat? = null
            for (index in 0 until extractor.trackCount) {
                val candidate = extractor.getTrackFormat(index)
                if (candidate.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true) {
                    track = index
                    format = candidate
                    break
                }
            }
            if (track < 0 || format == null) return DecodedAudio(emptyList(), 0.0)
            extractor.selectTrack(track)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: return DecodedAudio(emptyList(), 0.0)
            val sourceDuration = if (format.containsKey(MediaFormat.KEY_DURATION))
                format.getLong(MediaFormat.KEY_DURATION) / 1_000_000.0 else 0.0
            decoder = MediaCodec.createDecoderByType(mime)
            decoder.configure(format, null, null, 0)
            decoder.start()

            val windows = mutableListOf<EnergyWindow>()
            val info = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            var sampleRate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) format.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 44100
            var channels = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 1
            var pcmEncoding = 2 // AudioFormat.ENCODING_PCM_16BIT
            val samplesPerWindow = max(1, (sampleRate * WINDOW_SECONDS).roundToInt())
            var sumSquares = 0.0
            var sampleCount = 0
            var windowStart = 0.0
            var totalSamples = 0L

            while (!outputDone) {
                if (!inputDone) {
                    val inputIndex = decoder.dequeueInputBuffer(10_000)
                    if (inputIndex >= 0) {
                        val inputBuffer = decoder.getInputBuffer(inputIndex)!!
                        val size = extractor.readSampleData(inputBuffer, 0)
                        if (size < 0) {
                            decoder.queueInputBuffer(inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            decoder.queueInputBuffer(inputIndex, 0, size, extractor.sampleTime, extractor.sampleFlags)
                            extractor.advance()
                        }
                    }
                }

                when (val outputIndex = decoder.dequeueOutputBuffer(info, 10_000)) {
                    MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val outFormat = decoder.outputFormat
                        if (outFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) sampleRate = outFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        if (outFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) channels = outFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        if (outFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) pcmEncoding = outFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
                    }
                    MediaCodec.INFO_TRY_AGAIN_LATER -> Unit
                    else -> if (outputIndex >= 0) {
                        val output = decoder.getOutputBuffer(outputIndex)
                        if (output != null && info.size > 0) {
                            output.position(info.offset)
                            output.limit(info.offset + info.size)
                            val pcm = output.slice().order(java.nio.ByteOrder.LITTLE_ENDIAN)
                            val bytesPerSample = if (pcmEncoding == 4) 4 else 2
                            val count = info.size / bytesPerSample
                            for (i in 0 until count) {
                                val sample = if (bytesPerSample == 4) pcm.float.toDouble()
                                    else pcm.short.toDouble() / 32768.0
                                val monoSample = sample
                                sumSquares += monoSample * monoSample
                                sampleCount++
                                if (sampleCount >= samplesPerWindow * channels) {
                                    val rms = sqrt(sumSquares / sampleCount).coerceAtLeast(1e-9)
                                    windows += EnergyWindow(windowStart, 20.0 * kotlin.math.log10(rms))
                                    windowStart += sampleCount.toDouble() / (sampleRate * channels)
                                    totalSamples += sampleCount
                                    sumSquares = 0.0
                                    sampleCount = 0
                                }
                            }
                        }
                        outputDone = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        decoder.releaseOutputBuffer(outputIndex, false)
                    }
                }
            }
            if (sampleCount > 0) {
                val rms = sqrt(sumSquares / sampleCount).coerceAtLeast(1e-9)
                windows += EnergyWindow(windowStart, 20.0 * kotlin.math.log10(rms))
                totalSamples += sampleCount
            }
            val decodedDuration = if (sampleRate > 0 && channels > 0)
                totalSamples.toDouble() / (sampleRate * channels) else 0.0
            return DecodedAudio(windows, max(sourceDuration, decodedDuration))
        } finally {
            try { decoder?.stop() } catch (_: Exception) { }
            try { decoder?.release() } catch (_: Exception) { }
            extractor.release()
        }
    }

    private fun Double.roundTo(places: Int): Double {
        val factor = Math.pow(10.0, places.toDouble())
        return kotlin.math.round(this * factor) / factor
    }
}
