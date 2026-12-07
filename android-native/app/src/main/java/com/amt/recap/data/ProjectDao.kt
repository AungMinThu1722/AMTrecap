package com.amt.recap.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface ProjectDao {
    @Query("SELECT * FROM projects ORDER BY updatedAt DESC")
    fun observeProjects(): Flow<List<ProjectEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(project: ProjectEntity): Long

    @Update
    suspend fun update(project: ProjectEntity)

    @Query("DELETE FROM projects WHERE id = :projectId")
    suspend fun delete(projectId: Long)

    @Query("SELECT * FROM dialogue_parts WHERE projectId = :projectId ORDER BY partNumber ASC")
    fun observeDialogueParts(projectId: Long): Flow<List<DialoguePartEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertDialogueParts(parts: List<DialoguePartEntity>)

    @androidx.room.Update
    suspend fun updateDialoguePart(part: DialoguePartEntity)

    @Query("DELETE FROM dialogue_parts WHERE projectId = :projectId")
    suspend fun deleteDialogueParts(projectId: Long)
}
