# Cámara TV Aula (Modo Mamá + Nube + APK Android + iPhone)

Aplicación pensada para que una persona mayor pueda proyectar la cámara de su celular al televisor en **pantalla completa horizontal 16:9** con **2 toques** y sin complicaciones técnicas.

---

## Opción recomendada (Cero PC en clase, ideal para Android TV / Google TV + Android + iPhone)

### Paso 1: Sube el servidor gratis a la nube (solo una vez)
El proyecto ya incluye [render.yaml](render.yaml) y [Dockerfile](Dockerfile) con **Modo Nube** automático (`CLOUD_MODE=1`):
1. Sube esta carpeta a un repositorio de GitHub.
2. En **Render.com** (plan gratuito), crea un **Blueprint** o **Web Service** conectado al repo (`buildCommand: npm install`, `startCommand: npm start`, variable `CLOUD_MODE=1`).
3. Render te dará una dirección fija con **HTTPS real** (ej. `https://camara-mama.onrender.com`), sin advertencias rojas en Android ni en iPhone.

### Paso 2: Instala la app en los dispositivos (una sola vez)

#### En Android (celular de tu mamá) → APK instalable con lector QR
El proyecto nativo está en `android-app/phone` (`Cámara Clase`):
- Puedes instalar [apks/CamaraClase-Celular.apk](apks/CamaraClase-Celular.apk) directamente o compilarla con Gradle / GitHub Actions (`.github/workflows/build-apk.yml`).
- Ábrela una vez y toca **`📷 Escanear código QR`** apuntando al QR de `/panel` o del televisor (o escribe la URL manualmente y sala `mama`).
- Desde ese momento, cada vez que toque **Cámara Clase**, abrirá directo la cámara con **4 botones gigantes**: **Enderezar (Girar)**, **Acercar**, **Congelar** y **Ocultar botones**, más el botón **Salir** para cerrar la sala y liberar la cámara.

#### En Android TV / Google TV (televisor del aula)
Tienes dos opciones muy fáciles:
1. **APK receptora para Android TV (`android-app/tv`):** instala `tv-debug.apk` en el Android TV / Google TV, ingresa la URL y sala `mama` una sola vez, y quedará como un ícono directo en la pantalla principal del televisor.
2. **Navegador del TV (TV Bro / BrowseHere):** abre `https://tu-app.onrender.com/tv?room=mama` y guárdalo en Favoritos.

#### En iPhone (por qué no usa APK y cómo dejarlo igual de fácil)
- Apple no permite instalar `.apk` ni archivos externos permanentes sin caducidad de 7 días.
- Con la URL HTTPS de la nube: abre `https://tu-app.onrender.com/cam?auto=1&room=mama&facil=1` en **Safari**, toca **Compartir → Agregar a pantalla de inicio**.
- Quedará un ícono permanente **"Cámara TV"** en la pantalla del iPhone que se abre a pantalla completa sin barras de Safari y sin caducar nunca.

---

## Uso local sin Internet (opcional con PC/laptop)

Si alguna vez no hay Internet en el salón:
1. Ejecuta `Iniciar-CamaraTV.bat` o `npm start` en una laptop conectada al mismo Wi-Fi.
2. Abre `/panel` en la laptop para ver las direcciones locales y códigos QR.

## Qué pasa si se va el Internet (Modo Sin Internet automático)

Las dos APK (`CamaraClase-Celular.apk` y `CamaraClase-AndroidTV.apk`) vienen en modo **Automático (Nube + Sin Internet)**:
1. Si hay Internet, conectan usando tu servidor en Render.
2. Si el salón **no tiene Internet** o **se cae en medio de la clase**, la app del celular enciende un servidor local interno (`8765`) y la app del Android TV la encuentra automáticamente por la red Wi-Fi (o usando la **Zona Wi-Fi / Hotspot** del celular si tampoco hay router).

## Pruebas automáticas

```bash
npm test
```
