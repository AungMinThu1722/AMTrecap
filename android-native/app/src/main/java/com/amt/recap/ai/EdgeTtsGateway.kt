package com.amt.recap.ai

import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

object EdgeTtsGateway {
    fun synthesizeToFile(
        endpoint: String,
        text: String,
        voice: String,
        rateMultiplier: Float,
        destination: File,
        apiKey: String
    ) {
        require(apiKey.isNotBlank()) { "Settings မှာ Gateway API Key အရင်သိမ်းပါ။" }
        require(endpoint.startsWith("https://") || endpoint.startsWith("http://")) {
            "Settings မှာ Edge TTS gateway URL ကို မှန်ကန်စွာ ထည့်ပါ။"
        }
        require(text.isNotBlank()) { "အသံထုတ်ရန် မြန်မာစာသား မရှိပါ။" }
        val percent = ((rateMultiplier.coerceIn(0.5f, 2.0f) - 1f) * 100f).toInt()
        val rate = if (percent >= 0) "+$percent%" else "$percent%"
        val request = JSONObject()
            .put("text", text)
            .put("voice", voice)
            .put("rate", rate)
            .put("format", "audio-24khz-48kbitrate-mono-mp3")
        val url = endpoint.trimEnd('/') + "/v1/synthesize"
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 20_000
            connection.readTimeout = 180_000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "audio/mpeg, application/json")
            connection.setRequestProperty("X-API-Key", apiKey)
            val bytes = request.toString().toByteArray(Charsets.UTF_8)
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { it.write(bytes) }

            val status = connection.responseCode
            if (status !in 200..299) {
                val body = connection.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                val detail = runCatching { JSONObject(body).optString("error").ifBlank { JSONObject(body).optString("detail") } }
                    .getOrNull()?.takeIf { it.isNotBlank() } ?: body.take(300)
                error("Edge TTS gateway HTTP $status: " + detail.ifBlank { "Request failed" })
            }

            val contentType = connection.contentType.orEmpty().lowercase()
            val audio = if (contentType.contains("json")) {
                val body = connection.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(body)
                val encoded = json.optString("audio").ifBlank { json.optString("data") }
                require(encoded.isNotBlank()) { "Gateway response ထဲမှာ MP3 audio မပါပါ။" }
                Base64.decode(encoded.substringAfter("base64,", encoded), Base64.DEFAULT)
            } else {
                connection.inputStream.use { it.readBytes() }
            }
            val isId3 = audio.size > 128 && audio[0] == 0x49.toByte() && audio[1] == 0x44.toByte() && audio[2] == 0x33.toByte()
            val isMpegFrame = audio.size > 128 && audio[0] == 0xFF.toByte() && (audio[1].toInt() and 0xE0) == 0xE0
            require(isId3 || isMpegFrame) { "Gateway က valid MP3 audio ပြန်မပေးပါ။" }
            destination.parentFile?.mkdirs()
            destination.writeBytes(audio)
        } finally {
            connection.disconnect()
        }
    }
}