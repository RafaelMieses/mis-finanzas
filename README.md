# Mis Finanzas

Aplicación web multiusuario para ingresos, gastos, metas, pagos y presupuestos. La interfaz es una PWA; Express sirve el cliente y la API, y PostgreSQL conserva los datos separados por espacio de trabajo.

## Arquitectura y modelo relacional

```mermaid
erDiagram
  USERS ||--o{ ORGANIZATION_MEMBERS : pertenece
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : incluye
  USERS ||--o{ USER_SESSIONS : autentica
  USERS ||--o{ PASSWORD_RESET_TOKENS : recupera
  ORGANIZATIONS ||--|| FINANCIAL_SETTINGS : configura
  ORGANIZATIONS ||--o{ MOVEMENTS : registra
  ORGANIZATIONS ||--o{ FINANCIAL_GOALS : define
  FINANCIAL_GOALS ||--o{ GOAL_CONTRIBUTIONS : recibe
  ORGANIZATIONS ||--o{ SCHEDULED_PAYMENTS : programa
  ORGANIZATIONS ||--o{ RECURRING_EXPENSES : programa
  ORGANIZATIONS ||--o{ BUDGETS : limita
  ORGANIZATIONS ||--o{ AUDIT_LOGS : audita
  USERS o|--o{ AUDIT_LOGS : ejecuta
```

El esquema Prisma y la migración PostgreSQL inicial están en [`prisma/schema.prisma`](./prisma/schema.prisma) y [`prisma/migrations/20261224134116_init/migration.sql`](./prisma/migrations/20261224134116_init/migration.sql). Los datos financieros están separados en tablas de movimientos, metas/aportes, pagos, gastos recurrentes y presupuestos. Las claves foráneas tienen acciones `ON DELETE` explícitas; los registros financieros usan borrado lógico, las sesiones y membresías se eliminan al borrar su usuario y las contribuciones pertenecen a una meta dentro del mismo espacio de trabajo. Hay índices para claves foráneas, búsquedas, categorías, fechas, sesiones y auditoría, además de restricciones SQL para importes, cuotas, fechas, tasas y prioridades.

## Primer inicio

Requisitos: Node.js 22.12 o posterior y una instancia PostgreSQL accesible.

1. Crea una base de datos PostgreSQL y copia `.env.example` a `.env`.
2. Cambia `DATABASE_URL`, `APP_ORIGIN` y las credenciales de `SEED_ADMIN_*`. Usa una contraseña de seed distinta en cada entorno. `APP_ORIGIN` debe ser el origen exacto del sitio, sin una ruta ni `/` final.
3. Configura `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `SMTP_FROM` para habilitar la recuperación por correo.
4. Instala y prepara el esquema:

   ```powershell
   npm install
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   npm start
   ```

5. Abre `http://localhost:3000`. El seed crea un administrador y datos demostrativos; usa las credenciales definidas en `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD`.

`npm run db:migrate` aplica migraciones pendientes sin borrar información. Después de editar el esquema, crea y revisa una migración nueva en desarrollo, regenera Prisma Client y aplícala antes de iniciar la nueva versión. El seed es repetible y no duplica los datos demostrativos.

## Autenticación y autorización

- Registro con contraseña de al menos 12 caracteres (hasta 72 bytes UTF-8 por el límite de bcrypt), hash bcrypt y espacio de trabajo privado por cuenta.
- Sesiones opacas aleatorias en cookies `HttpOnly`, `SameSite=Lax`, con hash de token en PostgreSQL, expiración configurable y revocación al cerrar sesión o restablecer la contraseña. En `NODE_ENV=production` la cookie requiere HTTPS.
- Middleware de autenticación en toda ruta privada, autorización `admin`/`member` para escrituras y respuestas `401`/`403`.
- Bloqueo de 15 minutos después de cinco contraseñas incorrectas y límites de intentos por IP.
- Recuperación mediante token de un solo uso, almacenado hasheado y válido 30 minutos. Si SMTP no está configurado, la API responde `503` explícitamente.
- El administrador puede invitar desde **Ajustes > Equipo**; el enlace expira en 24 horas y solo se acepta una vez. Las invitaciones solo conceden `member` o `viewer`, y el servidor aplica los permisos aunque se omita la interfaz.
- Las escrituras de navegador exigen el origen configurado y un encabezado de solicitud del mismo origen; el contenido JSON y el CSP también están restringidos.
- Los datos y las consultas siempre se limitan al `organizationId` de la membresía autenticada. Cada registro crea un espacio privado con rol `admin`; el administrador puede incorporar cuentas nuevas como `member` o `viewer`.
- El registro y la aceptación de invitación requieren una casilla de privacidad sin marcar previamente. El inicio de sesión vuelve a pedir aceptación explícita de la versión vigente para las cuentas existentes; se persisten la versión y la hora UTC en `users`.
- PostgreSQL aplica una migración con triggers `updated_at`. Esta arquitectura usa Express y Prisma, no Supabase Auth; por ello no hay políticas RLS de Supabase. La autorización se aplica en el servidor y no debe exponerse la base de datos a clientes.
- En producción `APP_ORIGIN` debe ser HTTPS. El servidor redirige solicitudes HTTP al origen canónico y habilita HSTS; Vercel o el proxy debe enviar correctamente `X-Forwarded-Proto`.

## Vistas y API

En escritorio el dashboard conserva una barra lateral persistente; en móvil ofrece accesos inferiores a Inicio, Movimientos, Metas y Pagos, y un menú en cuadrícula para el resto. Cada vista tiene una URL propia (`/app/resumen`, `/app/metas`, etc.). No se cambia de vista deslizando y no se oculta el desbordamiento horizontal como sustituto de navegación.

Endpoints principales:

| Método y ruta | Función |
|---|---|
| `POST /api/auth/register` | Crear cuenta y espacio privado |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | Sesión |
| `POST /api/auth/password/forgot`, `POST /api/auth/password/reset` | Recuperación |
| `POST /api/auth/invitations`, `POST /api/auth/invitations/accept` | Invitar y unir miembros al espacio |
| `GET /api/members` | Consultar el equipo (solo administrador) |
| `GET /api/data`, `PUT /api/data` | Cargar y guardar el espacio financiero en una transacción |
| `GET /api/movements` | Listar con `page`, `pageSize`, `type`, `category`, `from`, `to` y `search` |
| `POST`, `PATCH`, `DELETE /api/movements/:id` | CRUD de movimientos; `DELETE` aplica borrado lógico |

El guardado del espacio utiliza una revisión optimista: si otra sesión ya modificó los datos, responde `409` para evitar sobrescribir cambios silenciosamente. La pantalla de Movimientos consume el endpoint paginado y permite filtrar por tipo, categoría, texto y fechas. Las operaciones de escritura y sus eventos de auditoría se confirman dentro de transacciones.

## Datos previos, PWA y operación

Esta versión ya no usa `localStorage` como fuente de datos ni es una página autónoma: requiere servidor y PostgreSQL para iniciar sesión. Para trasladar información de la PWA anterior, exporta un JSON desde Ajustes, inicia sesión en la nueva versión y usa **Ajustes > Respaldo > Importar**. La aplicación valida el respaldo y lo guarda en el espacio autenticado. No se importan datos locales automáticamente entre cuentas.

El service worker almacena solo la interfaz estática; nunca almacena respuestas de la API. Sin conexión se muestra la interfaz, pero iniciar sesión y guardar o consultar datos requiere conectividad con el servidor.

Las páginas `/privacidad`, `/terminos` y `/cookies` contienen los avisos requeridos; el pie de página enlaza a ellas. El aviso de cookies ofrece opciones visualmente equivalentes, conserva la decisión en `localStorage` y solo permite consultar la tasa USD/DOP tras aceptación. No hay analítica ni publicidad. La cookie de sesión es esencial y se describe en `/cookies`.

**Revisión legal requerida antes de producción:** los textos legales son borradores, no una certificación de cumplimiento. En particular, el operador debe aprobar los plazos concretos de conservación, la ubicación/protecciones de los proveedores y el cifrado en reposo; la política marca esas cuestiones como pendientes y no inventa plazos. Debe obtenerse revisión de un abogado dominicano.

Para desplegar, usa HTTPS, secretos únicos fuera del repositorio, PostgreSQL con backups probados, SMTP verificado y `NODE_ENV=production`. El servidor sirve solo los recursos públicos permitidos; no expone `.env`, el código del servidor ni los directorios de dependencias. El repositorio de trabajo no tiene Git disponible, no se ha podido auditar un historial, y no se ha inicializado ni conectado a GitHub.

Validación local: `npm run check` (sintaxis y pruebas unitarias). Las pruebas E2E multi-navegador requieren una base PostgreSQL, Playwright y sus navegadores instalados; no se han simulado como pruebas contra Supabase. TypeScript estricto no aplica al código actual, que está escrito en JavaScript. El acceso a PostgreSQL y el envío SMTP requieren servicios configurados en el entorno.

## Accesos necesarios para una siguiente fase

- **GitHub:** login de GitHub CLI hecho por el propietario (`gh auth login`), propietario/organización, nombre y visibilidad del repositorio, y autorización explícita para publicar. No compartas tokens en el chat.
- **Supabase:** organización y referencia del proyecto, URL y `ANON_KEY` pública mediante variables locales; credenciales del CLI por login interactivo. Confirma expresamente el proyecto/entorno y la aplicación de migraciones. Nunca se solicita ni se coloca `SERVICE_ROLE_KEY` en el cliente.
- **Vercel:** login de Vercel CLI del propietario, equipo/proyecto, repositorio destino, dominio/origen de producción y autorización explícita para crear variables y hacer despliegues. Los secretos se ingresan en el panel o en el entorno local, nunca en el repositorio ni en el chat.

## Acceso al panel de administración

El panel no tiene un enlace visible ni usa `/admin`. Su ruta privada se configura con `ADMIN_BASE_PATH`; por defecto es `/__control-privado`.

1. Configura `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` con credenciales fuertes y únicas en el servidor; no las publiques ni las envíes por chat.
2. Asegúrate de que `DATABASE_URL` apunte a la base correcta y revisa el contenido de `prisma/seed.js`: el seed también crea datos demostrativos, por lo que no debe ejecutarse a ciegas en producción.
3. El seed crea el usuario y lo registra en `admin_users` con MFA obligatorio.
4. Inicia sesión normalmente en `/` con el correo y contraseña del seed.
5. Una vez que MFA esté implementado y verificado, abre `https://<dominio>/__control-privado/` (o la ruta configurada en `ADMIN_BASE_PATH`).
6. Si no hay un admin activo o no existe una verificación MFA reciente, el guard responde `404`. No se puede desbloquear desde el navegador, `localStorage` ni cambiando un rol enviado por el cliente.

**Limitación actual:** el guard exige `mfaVerifiedAt` reciente para el admin, pero la aplicación todavía no incluye el flujo de enrolamiento/verificación TOTP. Por tanto, con la configuración segura del seed no es posible completar el acceso al panel hasta implementar ese flujo. No desactives MFA para evitar el guard en producción.
