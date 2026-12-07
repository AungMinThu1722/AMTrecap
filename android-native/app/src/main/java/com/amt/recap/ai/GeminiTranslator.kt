package com.amt.recap.ai
import com.amt.recap.data.DialoguePartEntity
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object GeminiTranslator {
    fun translateParts(apiKey: String, parts: List<DialoguePartEntity>): Map<Int, String> {
        require(apiKey.isNotBlank()) { "Gemini API Key ကို Settings မှာ ထည့်ပါ" }
        require(parts.isNotEmpty()) { "ဘာသာပြန်ရန် Dialogue မရှိသေးပါ" }
        val input = JSONArray()
        parts.forEach { input.put(JSONObject().put("part", it.partNumber).put("text", it.sourceText)) }
        val prompt = """Translate these numbered dialogue turns into natural spoken Burmese (Myanmar), suitable for dubbing.
They are separate character dialogue/subtitle segments, NOT narration.
Preserve every part number exactly. Never merge, omit, reorder, or move text between parts.
Keep names and pronouns consistent. Return ONLY a JSON array with integer "part" and string "translation".
Input: $input"""
        val body = JSONObject()
            .put("contents", JSONArray().put(JSONObject().put("parts", JSONArray().put(JSONObject().put("text", prompt)))))
            .put("generationConfig", JSONObject().put("responseMimeType", "application/json"))
        val conn = URL("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=$apiKey").openConnection() as HttpURLConnection
        return try {
            conn.requestMethod = "POST"; conn.connectTimeout = 20000; conn.readTimeout = 120000; conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = conn.responseCode
            val response = (if (status in 200..299) conn.inputStream else conn.errorStream).bufferedReader().use { it.readText() }
            if (status !in 200..299) {
                val detail = runCatching { JSONObject(response).optJSONObject("error")?.optString("message") }.getOrNull()
                error(detail?.takeIf { it.isNotBlank() } ?: "Gemini request failed (HTTP $status)")
            }
            val text = JSONObject(response).getJSONArray("candidates").getJSONObject(0)
                .getJSONObject("content").getJSONArray("parts").getJSONObject(0).getString("text").trim()
            val clean = text.removePrefix("```json").removePrefix("```").removeSuffix("```").trim()
            val result = JSONArray(clean)
            buildMap {
                for (i in 0 until result.length()) {
                    val item = result.getJSONObject(i)
                    put(item.getInt("part"), item.getString("translation").trim())
                }
            }
        } finally { conn.disconnect() }
    }
}