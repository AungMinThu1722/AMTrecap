package com.amt.recap.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "dialogue_parts",
    indices = [Index(value = ["projectId", "partNumber"], unique = true)]
)
data class DialoguePartEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val projectId: Long,
    val partNumber: Int,
    val startSeconds: Double,
    val endSeconds: Double,
    val durationSeconds: Double,
    val sourceText: String = "",
    val translatedText: String = "",
    val audioFilePath: String? = null,
    val audioDurationMs: Long? = null,
    val audioRequestHash: String? = null
)
