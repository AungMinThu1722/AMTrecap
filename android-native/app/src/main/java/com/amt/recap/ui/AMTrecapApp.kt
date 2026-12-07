package com.amt.recap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.amt.recap.data.ProjectDao
import com.amt.recap.data.ProjectEntity
import kotlinx.coroutines.launch

private val Bg = Color(0xFF0B0D12)
private val Panel = Color(0xFF151923)
private val Accent = Color(0xFF70E0C0)
private val Muted = Color(0xFF9299A8)
private enum class Tab { HOME, STUDIO, SETTINGS }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AMTrecapApp(projectDao: ProjectDao) {
    var tab by remember { mutableStateOf(Tab.HOME) }
    var selectedProjectId by remember { mutableStateOf<Long?>(null) }
    var showCreate by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    val projectFlow = remember(projectDao) { projectDao.observeProjects() }
    val projects by projectFlow.collectAsStateWithLifecycle(initialValue = emptyList())
    val selectedProject = projects.firstOrNull { it.id == selectedProjectId }
    val scope = rememberCoroutineScope()

    Scaffold(
        containerColor = Bg,
        topBar = {
            if (tab != Tab.STUDIO) TopAppBar(
                title = {
                    Column {
                        Text("AMTrecap", fontWeight = FontWeight.Bold)
                        Text("Native video production studio", color = Muted, style = MaterialTheme.typography.labelSmall)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Bg, titleContentColor = Color.White)
            )
        },
        bottomBar = {
            if (tab != Tab.STUDIO) NavigationBar(containerColor = Panel) {
                NavigationBarItem(tab == Tab.HOME, { tab = Tab.HOME }, icon = { Icon(Icons.Default.Home, null) }, label = { Text("Home") })
                NavigationBarItem(tab == Tab.STUDIO, { tab = Tab.STUDIO }, icon = { Icon(Icons.Default.VideoLibrary, null) }, label = { Text("Studio") })
                NavigationBarItem(tab == Tab.SETTINGS, { tab = Tab.SETTINGS }, icon = { Icon(Icons.Default.Settings, null) }, label = { Text("Settings") })
            }
        },
        floatingActionButton = {
            if (tab == Tab.HOME) FloatingActionButton(onClick = { showCreate = true }, containerColor = Accent, contentColor = Bg) {
                Icon(Icons.Default.Add, contentDescription = "Create project")
            }
        }
    ) { padding ->
        when (tab) {
            Tab.HOME -> LazyColumn(
                modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                contentPadding = PaddingValues(vertical = 20.dp)
            ) {
                item {
                    Text("Your workspace", color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                    Text("Create a project and build your video step by step.", color = Muted)
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        SummaryCard("PROJECTS", projects.size.toString(), Modifier.weight(1f))
                        SummaryCard("STORAGE", "ON DEVICE", Modifier.weight(1f))
                    }
                }
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(22.dp)) {
                        Row(Modifier.fillMaxWidth().padding(18.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Icon(Icons.Default.FolderOpen, null, tint = Accent, modifier = Modifier.size(30.dp))
                            Column(Modifier.weight(1f)) {
                                Text("Start a new recap", color = Color.White, fontWeight = FontWeight.SemiBold)
                                Text("Create a local project workspace.", color = Muted, style = MaterialTheme.typography.bodySmall)
                            }
                            Button(onClick = { showCreate = true }) { Text("Create") }
                        }
                    }
                }
                item { Text("Recent projects", color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold) }
                if (projects.isEmpty()) {
                    item {
                        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
                            Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Icon(Icons.Default.VideoLibrary, null, tint = Muted, modifier = Modifier.size(36.dp))
                                Text("No projects yet", color = Color.White, fontWeight = FontWeight.SemiBold)
                                Text("Locally saved projects will appear here.", color = Muted)
                            }
                        }
                    }
                } else {
                    items(projects, key = { it.id }) { project ->
                        Card(
                            modifier = Modifier.fillMaxWidth().clickable {
                                selectedProjectId = project.id
                                tab = Tab.STUDIO
                            },
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(18.dp)
                        ) {
                            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(project.name, color = Color.White, fontWeight = FontWeight.SemiBold)
                                    Text("Created " + java.text.DateFormat.getDateInstance().format(java.util.Date(project.createdAt)), color = Muted, style = MaterialTheme.typography.bodySmall)
                                    Text(if (project.sourceVideoUri != null) "VIDEO IMPORTED" else project.workflowStage, color = Accent, style = MaterialTheme.typography.labelSmall)
                                }
                                TextButton(onClick = { scope.launch { projectDao.delete(project.id) } }) { Text("Delete", color = Color(0xFFFF8B8B)) }
                            }
                        }
                    }
                }
            }
            Tab.STUDIO -> {
                if (selectedProject != null) {
                    StudioScreen(selectedProject, projectDao) { tab = Tab.HOME }
                } else {
                    Column(Modifier.fillMaxSize().padding(padding).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Choose a project", color = Color.White, style = MaterialTheme.typography.headlineSmall)
                        Text("Create a project first, then open it to import a video.", color = Muted)
                        Button(onClick = { tab = Tab.HOME; showCreate = true }) { Text("Create project") }
                    }
                }
            }
            Tab.SETTINGS -> Placeholder("Settings", "Manual Gemini and AssemblyAI keys, Edge TTS preferences and local storage settings.", Modifier.padding(padding))
        }
    }

    if (showCreate) {
        AlertDialog(
            onDismissRequest = { showCreate = false },
            title = { Text("New project") },
            text = { OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Project name") }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = {
                    val clean = name.trim()
                    if (clean.isNotEmpty()) scope.launch {
                        val id = projectDao.insert(ProjectEntity(name = clean))
                        selectedProjectId = id
                        tab = Tab.STUDIO
                    }
                    name = ""
                    showCreate = false
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { showCreate = false; name = "" }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun SummaryCard(label: String, value: String, modifier: Modifier = Modifier) {
    Card(modifier = modifier, colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(18.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(label, color = Muted, style = MaterialTheme.typography.labelSmall)
            Text(value, color = Color.White, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun Placeholder(title: String, body: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(body, color = Muted)
        Text("Module pending implementation", color = Accent, style = MaterialTheme.typography.labelLarge)
    }
}
