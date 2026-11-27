package com.camaratvaula.phone

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.atomic.AtomicBoolean

class QrScannerView(
    context: Context,
    private val onQrResult: (String) -> Unit,
    private val onCancel: () -> Unit,
    private val onError: (String) -> Unit,
) : FrameLayout(context) {

    private val textureView = TextureView(context)
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var bgThread: HandlerThread? = null
    private var bgHandler: Handler? = null
    private val decoding = AtomicBoolean(false)
    private val stopped = AtomicBoolean(true)
    private var pendingCallback: (() -> Unit)? = null

    private val reader = MultiFormatReader().apply {
        setHints(
            mapOf(
                DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
                DecodeHintType.TRY_HARDER to true,
            )
        )
    }

    init {
        setBackgroundColor(Color.BLACK)
        addView(
            textureView,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        )

        val guideBox = View(context).apply {
            setBackgroundColor(Color.TRANSPARENT)
        }
        val guideSize = (resources.displayMetrics.density * 240).toInt()
        addView(
            guideBox,
            LayoutParams(guideSize, guideSize, Gravity.CENTER)
        )

        val hintText = TextView(context).apply {
            text = "Apunta la cámara al código QR de la pantalla"
            textSize = 16f
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.argb(175, 15, 23, 42))
            setPadding(36, 20, 36, 20)
        }
        addView(
            hintText,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {
                topMargin = (resources.displayMetrics.density * 48).toInt()
            }
        )

        val cancelBtn = Button(context).apply {
            text = "Cancelar"
            textSize = 16f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#DC2626"))
            setPadding(48, 22, 48, 22)
            setOnClickListener {
                stopScanning {
                    post { onCancel() }
                }
            }
        }
        addView(
            cancelBtn,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                bottomMargin = (resources.displayMetrics.density * 48).toInt()
            }
        )
    }

    fun startScanning() {
        if (!stopped.compareAndSet(true, false)) return
        visibility = View.VISIBLE
        startBackgroundThread()

        if (textureView.isAvailable) {
            openCamera(textureView.width, textureView.height)
        } else {
            textureView.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(surface: SurfaceTexture, w: Int, h: Int) {
                    if (!stopped.get()) openCamera(w, h)
                }
                override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, w: Int, h: Int) {}
                override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean = true
                override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
            }
        }
    }

    fun stopScanning(onClosed: (() -> Unit)? = null) {
        if (stopped.getAndSet(true)) {
            visibility = View.GONE
            onClosed?.invoke()
            return
        }
        visibility = View.GONE
        val cam = cameraDevice
        if (cam == null) {
            cleanupResources()
            onClosed?.invoke()
            return
        }
        pendingCallback = onClosed
        try {
            captureSession?.close()
        } catch (_: Exception) {}
        captureSession = null
        try {
            cam.close()
        } catch (_: Exception) {
            cameraDevice = null
            cleanupResources()
            val cb = pendingCallback
            pendingCallback = null
            cb?.invoke()
        }
    }

    private fun startBackgroundThread() {
        bgThread = HandlerThread("QrScanThread").apply { start() }
        bgHandler = Handler(bgThread!!.looper)
    }

    private fun cleanupResources() {
        try {
            imageReader?.close()
        } catch (_: Exception) {}
        imageReader = null

        bgThread?.quitSafely()
        bgThread = null
        bgHandler = null
    }

    @SuppressLint("MissingPermission")
    private fun openCamera(viewW: Int, viewH: Int) {
        val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        try {
            val backCameraId = manager.cameraIdList.firstOrNull { id ->
                val chars = manager.getCameraCharacteristics(id)
                chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: manager.cameraIdList.firstOrNull()

            if (backCameraId == null) {
                stopScanning { post { onError("No se encontró cámara disponible para escanear.") } }
                return
            }

            val chars = manager.getCameraCharacteristics(backCameraId)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val previewSizes = map?.getOutputSizes(SurfaceTexture::class.java) ?: arrayOf(Size(1280, 720))
            val chosen = previewSizes.minByOrNull {
                kotlin.math.abs(it.width - 1280) + kotlin.math.abs(it.height - 720)
            } ?: Size(1280, 720)

            val yuvSizes = map?.getOutputSizes(ImageFormat.YUV_420_888) ?: arrayOf(Size(640, 480))
            val scanSize = yuvSizes.firstOrNull { it.width in 480..1280 } ?: yuvSizes.first()

            imageReader = ImageReader.newInstance(scanSize.width, scanSize.height, ImageFormat.YUV_420_888, 2).apply {
                setOnImageAvailableListener({ ir ->
                    val img = try {
                        ir.acquireLatestImage()
                    } catch (_: Exception) {
                        null
                    } ?: return@setOnImageAvailableListener

                    if (stopped.get() || !decoding.compareAndSet(false, true)) {
                        img.close()
                        return@setOnImageAvailableListener
                    }

                    try {
                        val yPlane = img.planes[0]
                        val w = img.width
                        val h = img.height
                        val rowStride = yPlane.rowStride
                        val buf = yPlane.buffer
                        val packed = ByteArray(w * h)
                        if (rowStride == w) {
                            buf.get(packed, 0, packed.size)
                        } else {
                            val rowBuf = ByteArray(rowStride)
                            for (row in 0 until h) {
                                buf.position(row * rowStride)
                                val toRead = minOf(rowStride, buf.remaining())
                                buf.get(rowBuf, 0, toRead)
                                System.arraycopy(rowBuf, 0, packed, row * w, w)
                            }
                        }

                        val source = PlanarYUVLuminanceSource(packed, w, h, 0, 0, w, h, false)
                        val bitmap = BinaryBitmap(HybridBinarizer(source))
                        val result = reader.decodeWithState(bitmap)
                        val decodedText = result?.text?.trim().orEmpty()
                        if (decodedText.isNotEmpty() && !stopped.get()) {
                            stopScanning {
                                post { onQrResult(decodedText) }
                            }
                        }
                    } catch (_: Exception) {
                        // Frame did not contain a readable QR code yet
                    } finally {
                        reader.reset()
                        img.close()
                        decoding.set(false)
                    }
                }, bgHandler)
            }

            manager.openCamera(backCameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    if (stopped.get()) {
                        camera.close()
                        return
                    }
                    cameraDevice = camera
                    val tex = textureView.surfaceTexture ?: return
                    tex.setDefaultBufferSize(chosen.width, chosen.height)
                    val previewSurface = Surface(tex)
                    val scanSurface = imageReader!!.surface

                    try {
                        val afModes = chars.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)
                        val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(previewSurface)
                            addTarget(scanSurface)
                            if (afModes != null && afModes.contains(CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)) {
                                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                            }
                        }
                        camera.createCaptureSession(
                            listOf(previewSurface, scanSurface),
                            object : CameraCaptureSession.StateCallback() {
                                override fun onConfigured(session: CameraCaptureSession) {
                                    if (stopped.get()) return
                                    captureSession = session
                                    try {
                                        session.setRepeatingRequest(req.build(), null, bgHandler)
                                    } catch (_: Exception) {}
                                }

                                override fun onConfigureFailed(session: CameraCaptureSession) {
                                    stopScanning { post { onError("No se pudo iniciar la vista de escaneo.") } }
                                }
                            },
                            bgHandler
                        )
                    } catch (e: Exception) {
                        stopScanning { post { onError("Error al abrir sesión de cámara: ${e.message}") } }
                    }
                }

                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    cameraDevice = null
                    cleanupResources()
                }

                override fun onClosed(camera: CameraDevice) {
                    cameraDevice = null
                    cleanupResources()
                    val cb = pendingCallback
                    pendingCallback = null
                    cb?.invoke()
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    cameraDevice = null
                    cleanupResources()
                    if (!stopped.getAndSet(true)) {
                        post { onError("La cámara está ocupada por otra aplicación. Ciérrala e intenta de nuevo.") }
                    }
                }
            }, bgHandler)
        } catch (e: Exception) {
            stopScanning { post { onError("No se pudo abrir la cámara (${e.message}).") } }
        }
    }
}
