const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron')
const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')
const os = require('os')

// ── Portable hız fix: extract path'i sabit tut ────────────────
// Her açılışta yeniden extract etmemesi için userData ve temp'i
// EXE'nin yanındaki klasöre yönlendir
if (process.env.PORTABLE_EXECUTABLE_DIR) {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  app.setPath('userData', path.join(portableDir, 'Codeoil-data'))
  app.setPath('temp',     path.join(portableDir, 'Codeoil-temp'))
}

let mainWindow

Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }]))

let forceQuit = false

function getPythonPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'python-embed', 'python.exe')
  }
  const local = path.join(__dirname, 'python-embed', 'python.exe')
  return fs.existsSync(local) ? local : 'python'
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200, height: 750, minWidth: 800, minHeight: 500,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
    title: 'Codeoil',
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true
  })

  mainWindow.loadFile(path.join(__dirname, 'index.html'))

  mainWindow.on('close', (e) => {
    if (forceQuit) return
    e.preventDefault()
    mainWindow.webContents.send('app-close-requested')
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const ctrl = input.control || input.meta
    if (!ctrl) return
    if (input.key === 'c') { mainWindow.webContents.copy(); event.preventDefault() }
    else if (input.key === 'v') { mainWindow.webContents.paste(); event.preventDefault() }
    else if (input.key === 'x') { mainWindow.webContents.cut(); event.preventDefault() }
    else if (input.key === 'a') { mainWindow.webContents.selectAll(); event.preventDefault() }
  })
}

ipcMain.handle('confirm-close', () => { forceQuit = true; mainWindow.close() })

app.whenReady().then(createWindow)
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

ipcMain.handle('new-file', async () => {
  const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
    title: 'Yeni Python Dosyası Oluştur',
    defaultPath: path.join(os.homedir(), 'Desktop', 'yeni_dosya.py'),
    filters: [{ name: 'Python Dosyaları', extensions: ['py'] }]
  })
  if (canceled || !filePath) return null
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, '# ' + path.basename(filePath) + '\n\n', 'utf-8')
  return filePath
})

ipcMain.handle('open-file', async () => {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow, {
    title: 'Dosya Aç', defaultPath: os.homedir(),
    filters: [{ name: 'Python Dosyaları', extensions: ['py'] }],
    properties: ['openFile']
  })
  if (canceled || !filePaths.length) return null
  return filePaths[0]
})

ipcMain.handle('read-file', (_, fullPath) => fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf-8') : '')
ipcMain.handle('write-file', (_, { fullPath, content }) => { fs.writeFileSync(fullPath, content, 'utf-8'); return true })

ipcMain.handle('ask-save', async (_, fileName) => {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: 'Kaydedilmemiş Değişiklikler',
    message: `"${fileName}" dosyasında kaydedilmemiş değişiklikler var.`,
    detail: 'Kapatmadan önce kaydetmek istiyor musun?',
    buttons: ['Kaydet', 'Kaydetme', 'İptal'], defaultId: 0, cancelId: 2
  })
  return response
})

ipcMain.handle('save-as', async (_, { name, content }) => {
  const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
    title: 'Farklı Kaydet',
    defaultPath: path.join(os.homedir(), 'Desktop', name),
    filters: [{ name: 'Python Dosyaları', extensions: ['py'] }]
  })
  if (canceled || !filePath) return null
  fs.writeFileSync(filePath, content, 'utf-8')
  return filePath
})

let activeProc = null

ipcMain.handle('run-python', (_, { fullPath }) => {
  if (activeProc) { try { activeProc.kill() } catch(e) {} activeProc = null }
  const pythonExe = getPythonPath()
  const env = { ...process.env }
  if (app.isPackaged) {
    env.PYTHONHOME = path.join(process.resourcesPath, 'python-embed')
    env.PYTHONPATH = path.join(process.resourcesPath, 'python-embed', 'Lib')
  }
  const proc = spawn(pythonExe, ['-u', fullPath], { cwd: path.dirname(fullPath), env })
  activeProc = proc
  proc.stdout.on('data', d => mainWindow.webContents.send('py-stdout', d.toString()))
  proc.stderr.on('data', d => mainWindow.webContents.send('py-stderr', d.toString()))
  proc.on('close', code => { activeProc = null; mainWindow.webContents.send('py-close', code) })
  return true
})

ipcMain.handle('py-stdin', (_, text) => { if (activeProc && activeProc.stdin.writable) activeProc.stdin.write(text + '\n') })
ipcMain.handle('py-kill', () => { if (activeProc) { try { activeProc.kill() } catch(e) {} activeProc = null } })

// ── Quiz Kalıcı Depolama ──────────────────────────────────────
const QUIZ_STORE = path.join(app.getPath('userData'), 'quizzes.json')

function loadQuizStore() {
  try { return JSON.parse(fs.readFileSync(QUIZ_STORE, 'utf-8')) } catch { return [] }
}
function saveQuizStore(data) {
  fs.writeFileSync(QUIZ_STORE, JSON.stringify(data, null, 2), 'utf-8')
}

// Tüm quizleri döndür
ipcMain.handle('quiz-list', () => loadQuizStore())

// Quiz kaydet (yeni import)
ipcMain.handle('quiz-save', (_, quiz) => {
  const store = loadQuizStore()
  store.push(quiz)
  saveQuizStore(store)
  return quiz.id
})

// Quiz güncelle (task kodu + taskIndex)
ipcMain.handle('quiz-update', (_, { id, taskIndex, tasks }) => {
  const store = loadQuizStore()
  const idx = store.findIndex(q => q.id === id)
  if (idx !== -1) {
    store[idx].taskIndex = taskIndex
    store[idx].tasks = tasks
    saveQuizStore(store)
  }
})

// Quiz sil
ipcMain.handle('quiz-delete', (_, id) => {
  const store = loadQuizStore()
  saveQuizStore(store.filter(q => q.id !== id))
})

// ── Ayar Kalıcı Depolama ──────────────────────────────────────
const SETTINGS_STORE = path.join(app.getPath('userData'), 'settings.json')

function loadSettingsStore() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_STORE, 'utf-8')) } catch { return {} }
}

ipcMain.handle('settings-load', () => loadSettingsStore())
ipcMain.handle('settings-save', (_, data) => {
  const current = loadSettingsStore()
  fs.writeFileSync(SETTINGS_STORE, JSON.stringify({ ...current, ...data }, null, 2), 'utf-8')
  return true
})

ipcMain.handle('input-dialog', async (_, { title, message, placeholder }) => {
  // Electron'da native input dialog yok, renderer'dan özel modal kullanacağız
  // Bu handler sadece placeholder — renderer kendi modalını gösteriyor
  return null
})

ipcMain.handle('import-docx', async () => {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow, {
    title: 'Task Dosyası Seç', defaultPath: os.homedir(),
    filters: [{ name: 'Word Dosyası', extensions: ['docx'] }],
    properties: ['openFile']
  })
  if (canceled || !filePaths.length) return null
  const mammoth = require('mammoth')
  const result = await mammoth.convertToHtml({ path: filePaths[0] }, {
    convertImage: mammoth.images.imgElement(image =>
      image.read('base64').then(data => ({ src: `data:${image.contentType};base64,${data}` })))
  })
  // Birden fazla boşluğu koru — HTML normalde collapse eder
  const html = result.value.replace(/ {2,}/g, m => '&nbsp;'.repeat(m.length))
  return html
})

ipcMain.handle('select-task-folder', async () => {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow, {
    title: 'Task Dosyalarının Kaydedileceği Klasörü Seç',
    defaultPath: os.homedir(), properties: ['openDirectory']
  })
  if (canceled || !filePaths.length) return null
  return filePaths[0]
})

ipcMain.handle('write-task-file', async (_, { folder, name, content, silent }) => {
  let filePath = path.join(folder, name)
  if (!silent && fs.existsSync(filePath)) {
    const { filePath: newPath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: `"${name}" zaten var — farklı kaydet`, defaultPath: filePath,
      filters: [{ name: 'Python Dosyaları', extensions: ['py'] }]
    })
    if (canceled || !newPath) return null
    filePath = newPath
  }
  fs.writeFileSync(filePath, content, 'utf-8')
  return filePath
})
