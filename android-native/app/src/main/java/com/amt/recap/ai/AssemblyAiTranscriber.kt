package com.amt.recap.ai
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class TimedTranscript(val startSeconds: Double, val endSeconds: Double, val text: String)
object AssemblyAiTranscriber {
    fun transcribeChineseVideo(apiKey: String, video: File): List<TimedTranscript> {
        require(apiKey.isNotBlank()) { "AssemblyAI API Key ကို Settings မှာ ထည့်ပါ" }
        require(video.isFile) { "Video ဖိုင်ကို ရှာမတွေ့ပါ" }
        val audioUrl = upload(apiKey, video)
        val id = submit(apiKey, audioUrl)
        val result = poll(apiKey, id)
        val words = result.optJSONArray("words")
        if (words != null && words.length() > 0) {
            return (0 until words.length()).mapNotNull { i ->
                val item = words.optJSONObject(i) ?: return@mapNotNull null
                val text = item.optString("text").trim()
                if (text.isEmpty()) null else TimedTranscript(item.optLong("start") / 1000.0, item.optLong("end") / 1000.0, text)
            }
        }
        val transcript = result.optString("text").trim()
        return if (transcript.isEmpty()) emptyList() else listOf(TimedTranscript(0.0, 0.0, transcript))
    }
    private fun upload(key: String, file: File): String {
        val c = URL("https://api.assemblyai.com/v2/upload").openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.connectTimeout = 30000; c.readTimeout = 180000; c.doOutput = true
            c.setRequestProperty("authorization", key); c.setRequestProperty("Content-Type", "application/octet-stream")
            c.setFixedLengthStreamingMode(file.length())
            file.inputStream().use { input -> c.outputStream.use { output -> input.copyTo(output) } }
            val status = c.responseCode
            val response = (if (status in 200..299) c.inputStream else c.errorStream).bufferedReader().use { it.readText() }
            if (status !in 200..299) error("AssemblyAI upload failed ($status): ${err(response)}")
            return JSONObject(response).getString("upload_url")
        } finally { c.disconnect() }
    }
    private fun submit(key: String, audioUrl: String): String {
        val c = URL("https://api.assemblyai.com/v2/transcript").openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.connectTimeout = 20000; c.readTimeout = 30000; c.doOutput = true
            c.setRequestProperty("authorization", key); c.setRequestProperty("Content-Type", "application/json")
            val body = JSONObject().put("audio_url", audioUrl).put("language_code", "zh")
                .put("speech_model", "universal-2").put("punctuate", true).put("format_text", true)
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = c.responseCode
            val response = (if (status in 200..299) c.inputStream else c.errorStream).bufferedReader().use { it.readText() }
            if (status !in 200..299) error("AssemblyAI submit failed ($status): ${err(response)}")
            return JSONObject(response).getString("id")
        } finally { c.disconnect() }
    }
    private fun poll(key: String, id: String): JSONObject {
        repeat(360) {
            Thread.sleep(2000)
            val c = URL("https://api.assemblyai.com/v2/transcript/$id").openConnection() as HttpURLConnection
            try {
                c.requestMethod = "GET"; c.connectTimeout = 15000; c.readTimeout = 30000
                c.setRequestProperty("authorization", key)
                val status = c.responseCode
                val response = (if (status in 200..299) c.inputStream else c.errorStream).bufferedReader().use { it.readText() }
                if (status !in 200..299) error("AssemblyAI poll failed ($status): ${err(response)}")
                val json = JSONObject(response)
                when (json.optString("status")) {
                    "completed" -> return json
                    "error" -> error(json.optString("error", "Transcription failed"))
                }
            } finally { c.disconnect() }
        }
        error("AssemblyAI transcription timed out. Try again later.")
    }
    private fun err(body: String) = runCatching { JSONObject(body).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() } ?: body.take(250)
}