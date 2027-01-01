package com.cabscope.iranalyzer

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : TauriActivity() {
    private var tauriWebView: WebView? = null
    private var pendingZipBytes: ByteArray? = null

    private val folderPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val treeUri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        if (treeUri == null) {
            dispatchJs("window.__cabscopeAndroidCancelled && window.__cabscopeAndroidCancelled('folder')")
            return@registerForActivityResult
        }

        Thread {
            try {
                dispatchStatus("Reading folder from Android storage...")
                val outRoot = File(cacheDir, "cabscope_folder_import")
                if (outRoot.exists()) outRoot.deleteRecursively()
                outRoot.mkdirs()
                val oldWavImport = File(cacheDir, "cabscope_wav_import")
                if (oldWavImport.exists()) oldWavImport.deleteRecursively()

                val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
                val counter = IntArray(1)
                copyDocumentTreeWavs(treeUri, rootDocId, outRoot, counter)

                val quotedPath = JSONObject.quote(outRoot.absolutePath)
                dispatchJs("window.__cabscopeAndroidFolderPicked && window.__cabscopeAndroidFolderPicked($quotedPath, ${counter[0]})")
            } catch (e: Exception) {
                val quotedErr = JSONObject.quote(e.message ?: "Failed to read Android folder")
                dispatchJs("window.__cabscopeAndroidError && window.__cabscopeAndroidError($quotedErr)")
            }
        }.start()
    }

    private val filesPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = if (result.resultCode == Activity.RESULT_OK) result.data else null
        if (data == null) {
            dispatchJs("window.__cabscopeAndroidCancelled && window.__cabscopeAndroidCancelled('files')")
            return@registerForActivityResult
        }

        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        if (uris.isEmpty()) {
            dispatchJs("window.__cabscopeAndroidCancelled && window.__cabscopeAndroidCancelled('files')")
            return@registerForActivityResult
        }

        Thread {
            try {
                dispatchStatus("Importing ${uris.size} selected file(s)...")
                val outRoot = File(cacheDir, "cabscope_wav_import")
                if (!outRoot.exists()) outRoot.mkdirs()

                val copiedPaths = mutableListOf<String>()
                uris.forEachIndexed { idx, uri ->
                    val rawName = resolveDisplayName(uri) ?: "ir_${idx + 1}.wav"
                    val safeName = sanitizeSegment(rawName)
                    val isNamedWav = safeName.endsWith(".wav", ignoreCase = true)

                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    if (bytes != null && bytes.size >= 44) {
                        val hasWavMagic =
                            bytes[0] == 'R'.code.toByte() &&
                            bytes[1] == 'I'.code.toByte() &&
                            bytes[2] == 'F'.code.toByte() &&
                            bytes[3] == 'F'.code.toByte() &&
                            bytes[8] == 'W'.code.toByte() &&
                            bytes[9] == 'A'.code.toByte() &&
                            bytes[10] == 'V'.code.toByte() &&
                            bytes[11] == 'E'.code.toByte()

                        if (isNamedWav || hasWavMagic) {
                            val finalName = if (isNamedWav) safeName else "$safeName.wav"
                            val target = uniqueFile(outRoot, finalName)
                            target.writeBytes(bytes)
                            copiedPaths.add(target.absolutePath)
                        }
                    }
                }

                val jsonPaths = JSONArray(copiedPaths).toString()
                dispatchJs("window.__cabscopeAndroidFilesPicked && window.__cabscopeAndroidFilesPicked($jsonPaths)")
            } catch (e: Exception) {
                val quotedErr = JSONObject.quote(e.message ?: "Failed to read selected files")
                dispatchJs("window.__cabscopeAndroidError && window.__cabscopeAndroidError($quotedErr)")
            }
        }.start()
    }

    private val saveZipLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        val bytes = pendingZipBytes
        pendingZipBytes = null
        if (uri == null || bytes == null) {
            dispatchJs("window.__cabscopeAndroidZipSaved && window.__cabscopeAndroidZipSaved(false, '')")
            return@registerForActivityResult
        }
        Thread {
            try {
                contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                val name = JSONObject.quote(resolveDisplayName(uri) ?: "CabScope_Shortlist.zip")
                dispatchJs("window.__cabscopeAndroidZipSaved && window.__cabscopeAndroidZipSaved(true, $name)")
            } catch (e: Exception) {
                val err = JSONObject.quote(e.message ?: "Failed to save ZIP")
                dispatchJs("window.__cabscopeAndroidError && window.__cabscopeAndroidError($err)")
            }
        }.start()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        val bgColor = Color.parseColor("#101215")
        window.decorView.setBackgroundColor(bgColor)

        val rootView: View = findViewById(android.R.id.content)
        rootView.setBackgroundColor(bgColor)

        val controller = WindowInsetsControllerCompat(window, rootView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomPad = maxOf(sysBars.bottom, ime.bottom)
            view.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad)
            insets
        }
        ViewCompat.requestApplyInsets(rootView)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        tauriWebView = webView
        webView.setBackgroundColor(Color.parseColor("#101215"))
        webView.addJavascriptInterface(AndroidBridge(), "CabScopeAndroid")
    }

    private inner class AndroidBridge {
        @JavascriptInterface
        fun pickFolder() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                folderPickerLauncher.launch(intent)
            }
        }

        @JavascriptInterface
        fun pickWavFiles() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                val chooser = Intent.createChooser(intent, "Browse WAV Impulse Responses")
                filesPickerLauncher.launch(chooser)
            }
        }

        @JavascriptInterface
        fun saveZipBase64(fileName: String, base64Data: String) {
            runOnUiThread {
                try {
                    pendingZipBytes = android.util.Base64.decode(base64Data, android.util.Base64.DEFAULT)
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "application/zip"
                        putExtra(Intent.EXTRA_TITLE, fileName)
                    }
                    saveZipLauncher.launch(intent)
                } catch (e: Exception) {
                    val err = JSONObject.quote(e.message ?: "Failed to prepare ZIP")
                    dispatchJs("window.__cabscopeAndroidError && window.__cabscopeAndroidError($err)")
                }
            }
        }
    }

    private fun copyDocumentTreeWavs(
        treeUri: Uri,
        parentDocId: String,
        targetDir: File,
        counter: IntArray
    ) {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)

            while (cursor.moveToNext()) {
                val docId = cursor.getString(idIdx) ?: continue
                val name = cursor.getString(nameIdx) ?: continue
                val mime = cursor.getString(mimeIdx) ?: ""

                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                    val subDir = File(targetDir, sanitizeSegment(name))
                    subDir.mkdirs()
                    copyDocumentTreeWavs(treeUri, docId, subDir, counter)
                } else if (name.endsWith(".wav", ignoreCase = true)) {
                    val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                    val dest = uniqueFile(targetDir, sanitizeSegment(name))
                    contentResolver.openInputStream(docUri)?.use { input ->
                        dest.outputStream().use { output -> input.copyTo(output) }
                    }
                    counter[0] += 1
                    if (counter[0] % 10 == 0) {
                        dispatchStatus("Imported ${counter[0]} .wav files from folder...")
                    }
                }
            }
        }
    }

    private fun resolveDisplayName(uri: Uri): String? {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    val name = c.getString(idx)
                    if (!name.isNullOrBlank()) return name
                }
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')
    }

    private fun sanitizeSegment(name: String): String {
        return name.replace(Regex("[/\\\\:*?\"<>|]"), "_").ifBlank { "ir" }
    }

    private fun uniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val dot = name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var n = 2
        while (candidate.exists()) {
            candidate = File(dir, "${stem}_${n}${ext}")
            n++
        }
        return candidate
    }

    private fun dispatchStatus(message: String) {
        val quoted = JSONObject.quote(message)
        dispatchJs("window.__cabscopeAndroidStatus && window.__cabscopeAndroidStatus($quoted)")
    }

    private fun dispatchJs(script: String) {
        runOnUiThread {
            tauriWebView?.evaluateJavascript(script, null)
        }
    }
}
