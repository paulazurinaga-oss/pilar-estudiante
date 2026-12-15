# Despliegue de PILAR en Render con almacenamiento persistente

Render ejecuta el servidor web y un disco persistente en `/data/storage` conserva cuentas, archivos, mapas y colas JSON. Firebase Authentication, Firestore y Realtime Database son opcionales; si se configuran sus credenciales, la aplicación puede usar Firebase.

## Límites gratuitos

- El plan Starter y el disco persistente tienen costo, límites y disponibilidad según Render; confirma las condiciones actuales antes de vender.
- Una tarea en segundo plano no mantiene el servicio activo. Los trabajos se guardan en disco y se reanudan al reiniciar Render; mientras la pestaña está abierta, el navegador consulta el estado periódicamente.
- Las cargas web en Render están limitadas a 50 MB para mantener acotado el uso de memoria del servicio gratuito; la migración de archivos admite hasta 100 MB por archivo.
- Firebase Spark tiene cuotas acotadas que pueden cambiar. Comprueba los precios actuales antes de publicar: Firestore ofrece cuotas gratuitas diarias y almacenamiento limitado; Realtime Database tiene límites de almacenamiento y transferencia. PILAR no usa Firebase Cloud Storage.
- El procesamiento asíncrono evita esperar a Gemini en la solicitud inicial, pero no elimina los límites de carga, ancho de banda, cuotas de Gemini/Firebase ni el tiempo de arranque en frío.

## 1. Crear y configurar Firebase

1. Crea un proyecto Firebase y habilita **Authentication > Email/Password**, Cloud Firestore y Realtime Database.
2. Crea una cuenta de servicio del servidor con los permisos mínimos necesarios para Authentication, Firestore y Realtime Database. Guarda su archivo JSON fuera del repositorio.
3. Obtén la Web API Key del proyecto desde la configuración de Firebase. El servidor la usa para intercambiar credenciales de Email/Password; no se envía al navegador.
4. Aplica las reglas configuradas en [firebase.json](./firebase.json), [firestore.rules](./firestore.rules) y [database.rules.json](./database.rules.json). Las lecturas quedan limitadas al UID autenticado y las escrituras directas desde el cliente se bloquean; la app usa el servidor autenticado con Firebase Admin.

## 2. Migrar un respaldo de Render

Antes de reemplazar o reiniciar el servicio antiguo, exporta la carpeta `storage` completa y conserva el respaldo cifrado. Incluye cuentas, archivos, carpetas, compras y licencias; no publiques ni adjuntes ese respaldo al repositorio.

Con Node.js 22 y las dependencias instaladas, define temporalmente las variables Firebase y la ruta al respaldo:

```powershell
$env:PILAR_LEGACY_STORAGE = "C:\ruta-segura\storage"
npm run migrate:render-firebase -- --dry-run
npm run migrate:render-firebase
```

La migración copia perfiles y datos comerciales a Firestore, archivos a Realtime Database, y almacena el hash scrypt legado en `legacyAuth`. No copia sesiones. En el primer inicio de sesión, el servidor valida la contraseña existente, crea la cuenta Firebase Authentication conservando el ID anterior y elimina el registro de hash legado. Mantén el respaldo original cifrado hasta comprobar cuentas, archivos y compras.

Si una cuenta se autentica en Firebase con un ID distinto al ID legado, la migración se detiene por seguridad; no borres manualmente el registro ni crees una cuenta duplicada.

## 3. Crear el servicio Render

1. Conecta el repositorio a Render y crea un **Web Service** con `render.yaml` o usa **New > Blueprint**.
2. Mantén el plan `Free`; no configures disco persistente ni habilites servicios de pago.
3. En **Environment**, configura `STORAGE_DIR=/data/storage`, `GEMINI_API_KEY` y `PILAR_PUBLIC_URL`. Para habilitar cobros, completa también `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET`. El precio queda fijado en 20.000 ARS. Nunca pegues credenciales en el código, en un commit ni en un mensaje.
4. `PILAR_OPEN_REGISTRATION=true` habilita el alta de usuarios en la plantilla Render; puedes cambiarlo a `false` para pausar nuevos registros. Si usas Firebase, aplica `firestore.rules` y `database.rules.json` y configura las variables del `.env.example`.
5. Despliega y comprueba `https://<tu-servicio>.onrender.com/api/health`. Después prueba registro, inicio/cierre de sesión, almacenamiento, eliminación de cuenta, compra (si está configurada), mapa visual y transcripción.

Render proporciona HTTPS para el dominio `onrender.com`; no hace falta Caddy ni un proxy adicional. El servidor usa el disco persistente configurado en `STORAGE_DIR`; revisa `/api/health` y comprueba la escritura y lectura de datos después del primer despliegue.

## 4. Operación y restauración

- Revisa los límites de Firestore, Realtime Database, Render y Gemini con regularidad; las cuotas gratuitas no son ilimitadas.
- En la pestaña abierta, mapas e infografías consultan su trabajo hasta finalizar. Las transcripciones también exponen progreso y cancelación. Los trabajos se guardan en `/data/storage` y se reanudan cuando Render vuelve a iniciar.
- Exporta periódicamente Firestore y Realtime Database a un lugar cifrado separado. Prueba la restauración y no almacenes respaldos en el repositorio.
- Protege el disco y configura copias de seguridad: los archivos ahí almacenados son la fuente persistente cuando Firebase no está configurado.

El despliegue no puede verificarse contra un proyecto Firebase real sin las credenciales del operador. Ejecuta las pruebas locales antes de configurar el Blueprint y completa la prueba de aceptación con un proyecto de prueba y cuotas disponibles.
