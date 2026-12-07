package com.amt.recap

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.room.Room
import com.amt.recap.data.AppDatabase
import com.amt.recap.ui.AMTrecapApp
import com.amt.recap.ui.theme.AMTrecapTheme

class MainActivity : ComponentActivity() {
    private val database by lazy {
        Room.databaseBuilder(applicationContext, AppDatabase::class.java, "amtrecap-local.db")
            .addMigrations(AppDatabase.MIGRATION_1_2, AppDatabase.MIGRATION_2_3, AppDatabase.MIGRATION_3_4, AppDatabase.MIGRATION_4_5)
            .build()
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            AMTrecapTheme { AMTrecapApp(projectDao = database.projectDao()) }
        }
    }
}
