# EasyClass — Cámara del Celular al TV en 16:9

[![CI](https://github.com/EddySempai/EasyClass/actions/workflows/ci.yml/badge.svg)](https://github.com/EddySempai/EasyClass/actions/workflows/ci.yml)
[![Build Android APKs](https://github.com/EddySempai/EasyClass/actions/workflows/build-apk.yml/badge.svg)](https://github.com/EddySempai/EasyClass/actions/workflows/build-apk.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Aplicación diseñada para dar clases proyectando la cámara del celular (**Android o iPhone**) en el **televisor** a **pantalla completa horizontal 16:9**, cubriendo todo el ancho sin barras negras y dejando los controles visibles **únicamente en el teléfono**.

Incluye un **Modo Mamá (4 botones grandes)** pensado para personas mayores, **lector QR integrado** en la APK y **respaldo automático sin Internet** por Wi-Fi local o Zona Wi-Fi (Hotspot).

---

## Características principales

- **Pantalla completa 16:9 sin barras negras:** ajusta automáticamente cualquier orientación de cámara (`cover` o `contain`) y permite rotar `0° / 90° / 180° / 270°` con un toque aunque el teléfono tenga el giro bloqueado.
- **Controles solo en el teléfono (TV 100% limpio):** el televisor muestra únicamente la imagen en vivo; los botones quedan solo en el celular (y pueden ocultarse también con `Ocultar`).
- **Dos modos de interfaz:**
  - **Modo Mamá (`?facil=1`):** 4 botones grandes y claros (*Enderezar*, *Acercar*, *Congelar*, *Ocultar botones*) + botón `Salir`.
  - **Modo Docente completo:** zoom `1x–4x` (óptico + digital), paneo, puntero láser, dibujo en vivo sobre el video, modo pizarra / alto contraste, linterna, espejo y pausa en negro.
- **Modo Sin Internet automático:** si cae el Internet o no hay conexión en el aula, la APK del celular levanta su propio servidor HTTP/WebSocket local (`8765`) y la APK de Android TV la encuentra automáticamente vía UDP/NSD.
- **Portal de descargas y administrador en `/`:** descarga directa de ambas APK, generación de QR, apertura rápida para iPhone y cierre remoto de salas activas (`/api/rooms/close`).

---

## Arquitectura

```mermaid
flowchart LR
  Phone["📱 Celular<br/>(APK Android / Safari PWA)"]
  Cloud["☁️ Servidor Node.js<br/>(Render HTTPS + WSS)"]
  Local["📡 Servidor embebido en Celular<br/>(HTTP + WS :8765 + UDP/NSD :8766)"]
  TV["📺 Televisor<br/>(APK Android TV / Navegador)"]

  Phone -- "Con Internet: señalización WebRTC / respaldo" --> Cloud
  Cloud -- "Con Internet: enlace sala + QR" --> TV
  Phone -. "Sin Internet: Wi-Fi local o Hotspot" .-> Local
  Local -. "Autodescubrimiento sin IP" .-> TV
  Phone == "Video 16:9 en vivo (WebRTC P2P / Universal)" ==> TV
```

---

## Instalación rápida (configuración de 1 sola vez)

### 1. Subir el servidor a la nube (Render gratis)
El proyecto incluye [`render.yaml`](render.yaml) y [`Dockerfile`](Dockerfile) listos para producción (`CLOUD_MODE=1`, `/healthz`, `x-forwarded-proto`):
1. Conecta este repositorio en [Render](https://render.com) como **Web Service** o **Blueprint**.
2. Tu página principal (`https://<tu-app>.onrender.com/`) servirá automáticamente el portal de descargas de APK, los códigos QR y el panel administrador de salas.

### 2. Instalar en los dispositivos

| Dispositivo | Cómo instalarlo | Cómo se usa cada día |
| :--- | :--- | :--- |
| **Celular Android** | Descarga [`CamaraClase-Celular.apk`](apks/CamaraClase-Celular.apk) desde `/` o desde [Releases](https://github.com/EddySempai/EasyClass/releases), ábrela una vez y toca **`📷 Escanear código QR`** apuntando al QR del panel. | Tocar el ícono **Cámara Clase** → transmite directo en Modo Mamá. |
| **Android TV / Google TV** | Descarga [`CamaraClase-AndroidTV.apk`](apks/CamaraClase-AndroidTV.apk) desde `/` o [Releases](https://github.com/EddySempai/EasyClass/releases) e ingresa tu URL y sala fija (ej. `mama`) una sola vez. | Abrir **Cámara TV** en el televisor. |
| **iPhone (Safari PWA)** | Abre `https://<tu-app>.onrender.com/cam?auto=1&room=mama&facil=1` en Safari → **Compartir → Agregar a pantalla de inicio**. | Tocar el ícono guardado en la pantalla de inicio. |

### 3. ¿Qué pasa si se va el Internet?
Las APK trabajan por defecto en modo **Automático (Nube + Sin Internet)**:
- Si la nube no responde en `2.5 s` (o si activas **Usar Sin Internet ahora**), el celular inicia su servidor interno (`:8765`) y la app de Android TV lo detecta automáticamente en la misma red Wi-Fi o mediante la **Zona Wi-Fi (Hotspot)** del celular, sin escribir direcciones IP.

---

## Uso local en PC (opcional)

```bash
npm install
npm start
```
En Windows también puedes hacer doble clic en [`Iniciar-CamaraTV.bat`](Iniciar-CamaraTV.bat). El servidor local inicia HTTP (`3000`) para navegadores de Smart TV y HTTPS autofirmado (`3443`) para teléfonos en LAN.

---

## Estructura del repositorio

```text
├── android-app/
│   ├── phone/                 # App Android del celular (WebView, escáner QR ZXing, servidor offline)
│   └── tv/                    # App Android TV Leanback (autodescubrimiento UDP/NSD y pantalla completa)
├── apks/                      # APK compiladas listas para descarga e instalación
├── public/
│   ├── cam/                   # Estudio de cámara móvil + Modo Mamá (PWA)
│   ├── tv/                    # Receptor limpio 16:9 para el televisor
│   ├── panel/                 # Portal principal (/), descargas APK, QR y administrador de salas
│   └── shared/                # Matemática de encuadre 16:9 (tv-math.js), WS client y overlay
├── src/
│   ├── server.js              # Servidor HTTP/HTTPS, rutas APK/QR/API y soporte proxy nube
│   ├── rooms.js               # Gestión de salas, señalización WebRTC y retransmisión binaria
│   ├── certs.js               # Generación local de CA + certificado SAN para uso LAN offline
│   └── network.js             # Detección y priorización de interfaces IPv4 LAN
├── tests/                     # Pruebas unitarias y de integración (node --test)
├── Dockerfile
├── render.yaml
└── package.json
```

---

## Pruebas y verificación

```bash
npm run check
npm test
```

Las pruebas cubren los cálculos de transformación `16:9` (`cover`/`contain`, rotación y paneo), detección de red, certificados locales, ciclo de vida y cierre administrativo de salas (`/api/rooms/close`), modo nube con cabeceras proxy y descarga binaria de las APK.

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
