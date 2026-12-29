# Tienda online: pagos, pedidos y posventa

Estado: **todo el código está hecho y probado, y el pago online está apagado.** Mientras lo
esté, el carrito manda el pedido por WhatsApp. `/admin/ajustes` («Listo para abrir») dice en
cada momento qué falta para encenderlo.

## Qué falta para abrir

Lo que no es código, en este orden:

1. **Base de datos.** Aplicar en Supabase las migraciones pendientes, por orden de fecha:
   `20261228_catalogo_2027.sql`, `20261229_posventa_2027.sql` y `20261230_segunda_etapa.sql`.
   Se pega cada archivo entero en el SQL Editor. Se pueden aplicar antes de publicar: la web
   actual sigue funcionando con ellas. Las anteriores ya están puestas; no las repitas, porque
   la de posventa amplía funciones de la de venta online y volverían a la versión vieja.
2. **Datos legales.** Nombre completo del titular (`SITE.legalName` en `src/lib/site.ts`) y
   régimen de IVA (`invoices.vatRegime`, lo dice la gestoría). Sin los dos no se emiten
   facturas; al completarlos, cada compra lleva la suya y las que falten se hacen con un
   botón en `/admin/facturas`.
3. **Revisión legal** de `/condiciones-venta`, `/privacidad` y `/aviso-legal`. Después,
   `legalTermsReviewed: true`. Si el texto cambia, cambia también `termsVersion`: cada pedido
   guarda la versión que aceptó el cliente.
4. **Stripe**: cuenta verificada, Bizum activado y las variables de entorno de abajo.
5. **Productos**: 30 o más publicados, con sus tablas de tallas (`/admin/ajustes/tallas`).
6. **El interruptor**, lo último: `onlinePaymentEnabled: true`. Después, una compra real
   pequeña y su devolución.

Todo lo comercial (envío, plazos, devoluciones, hora límite) está en
`src/lib/commerce/store-config.ts`. De ahí lo leen la web, los emails, las condiciones de
venta y el asistente: se cambia en un solo sitio.

## De la compra a la entrega

```
Carrito ─► /checkout (una página: datos, entrega, montaje opcional y condiciones)
             │ POST /api/checkout/quote   precios, stock y envío reales (solo lectura)
             │ POST /api/checkout         crea el pedido, RESERVA el stock y abre Stripe
             ▼
           Stripe Checkout (la tarjeta nunca pasa por nuestro servidor)
             ├─ paga ────► /checkout/success   consulta el estado, no confirma nada
             └─ cancela ─► /checkout/cancel    cierra la sesión y devuelve el stock
             ▼
           POST /api/webhooks/stripe   la única fuente de verdad del pago
             ▼
           Emails (con las condiciones y la factura en PDF) ─► /admin/pedidos
             comprobar ─► embalar ─► etiqueta y aviso ─► entregado
             ▼
           /mi-pedido: seguimiento, factura, cambiar la dirección, cambiar talla o devolver
```

- **Mi pedido** se abre con el enlace de los emails, o con el número de pedido y el email.
- **Cambiar o devolver** (`/mi-pedido/cambios`): 30 días. **Desistir** (`/desistir`): sin
  iniciar sesión y con acuse de recibo por email.
- **Devoluciones** en `/admin/devoluciones`: al recibirlo se revisa, se decide si vuelve a la
  venta y se devuelve el dinero con el mismo método de pago.
- **Montaje al comprar**: crea la cita del taller cuando el pago se confirma.
- **Carrito guardado**: se manda por email si el cliente lo pide; un solo recordatorio, con
  baja en un clic.

## Stock

**Se reserva al empezar a pagar**, dentro de una transacción (`create_checkout_order`): se
bloquean las filas y se resta con `WHERE stock >= n`. Si falla una línea, se deshace todo. Dos
personas con la última unidad: solo una llega a pagar.

- La reserva dura `checkoutReservationMinutes` (30, el mínimo de Stripe). Se suelta una sola
  vez si no se paga: al cancelar, al caducar la sesión, en el siguiente checkout o por la noche.
- Un cobro que llega tarde intenta reservar otra vez. Si ya no queda, el pedido se marca para
  revisar y el email a la tienda llega con «[REVISAR]».
- Una devolución **no** repone el stock sola: se decide al revisar el producto.

## Reserva de motos con señal

Hecha y **apagada** (`motorcycleReservation.enabled`). Con 300 € se guarda una unidad de la
tienda 15 días; la señal se descuenta del precio. Las unidades y los precios se ponen en
`/admin/motos`. Antes de activarla: confirmar importe, días y qué pasa con la señal si el
cliente se echa atrás, y preguntar a la gestoría cómo se factura el anticipo, porque la web no
emite esa factura.

## Tareas automáticas (`vercel.json`)

Piden `Authorization: Bearer <CRON_SECRET>`; Vercel lo pone solo si la variable existe. Las
horas son UTC.

| Ruta | Cuándo | Qué hace |
|---|---|---|
| `/api/cron/noche` | 04:00 | Compara los cobros de Stripe con los pedidos, suelta reservas vencidas, recalcula los más vendidos y borra datos personales caducados |
| `/api/cron/dia` | 09:00 | Avisos de «vuelve a haber tu talla», petición de opinión, recordatorios del carrito y de la revisión de la moto, pedidos sin recoger y justificantes de desistimiento que no salieron |
| `/api/cron/generar-post` | lunes 10:00 | Borrador para el blog, para leerlo en `/admin/blog`. No hace nada con el blog oculto |

## Variables de entorno

Están todas explicadas en `.env.example`. Para cobrar hacen falta `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `SITE_URL=https://www.motokass.com` y `CRON_SECRET`. Conviene poner
`ORDER_LINK_SECRET` antes de abrir: si cambia después, los enlaces ya enviados dejan de
abrir el pedido.

### Dónde se puede cobrar

`paymentBlock()` (`src/lib/commerce/readiness.ts`) lo decide, para que una prueba no toque
nunca un pedido real:

| Dónde | Clave de Stripe | Además |
|---|---|---|
| Production | solo la real (`sk_live_…`) | |
| Preview | solo la de pruebas (`sk_test_…`) | base de datos de pruebas y `TEST_DATABASE=true` |
| En el ordenador | solo la de pruebas | |

Vercel solo dice en qué entorno está si se marca **Settings → Environment Variables → «Enable
access to System Environment Variables»**. Sin eso no se cobra en ningún sitio.

### Base de datos de pruebas

Hoy las vistas previas y la web publicada usan **la misma** base de datos. Para probar compras
en una vista previa:

1. Crear otro proyecto en Supabase y ejecutar todas las migraciones, por orden de fecha.
2. En Vercel, dar a las variables `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` de **Preview**
   los valores del proyecto nuevo y añadir ahí `TEST_DATABASE=true` y las claves de prueba de
   Stripe.
3. En la rama de pruebas, `onlinePaymentEnabled` y `legalTermsReviewed` a `true`, sin
   llevarlo a `main`.

## Stripe

Webhook: `https://www.motokass.com/api/webhooks/stripe`, **con www** (sin ella la dirección
redirige y el aviso no llega). Eventos:

| Evento | Qué pasa con el pedido |
|---|---|
| `checkout.session.completed` | Pagado, y salen los emails. Si el pago aún está en curso, mantiene la reserva |
| `checkout.session.async_payment_succeeded` | Pagado |
| `checkout.session.async_payment_failed` | Cancelado, y el stock vuelve |
| `checkout.session.expired` | Cancelado, y el stock vuelve |
| `payment_intent.payment_failed` | Solo se apunta: el cliente puede reintentar |
| `charge.refunded` | Devuelto, entero o en parte |

Los avisos repetidos se ignoran. Si se pierde alguno, la tarea de la noche lo detecta.

### Probar en el ordenador

1. `.env` con la base de datos de pruebas y claves `sk_test_…`.
2. `npm run dev` y, en otra terminal,
   `stripe listen --forward-to localhost:4321/api/webhooks/stripe`. El `whsec_…` que imprime
   va en `STRIPE_WEBHOOK_SECRET`.
3. Tarjetas: `4242 4242 4242 4242` (paga), `4000 0000 0000 0002` (rechazada),
   `4000 0025 0000 3155` (pide confirmación del banco).
4. Repasar: compra con envío y con recogida, cancelar en Stripe, dejar caducar la sesión,
   repetir un webhook desde el Dashboard, cambiar talla, devolver y reembolsar desde el panel.

`npm test` cubre lo mismo sin red, con PostgreSQL en memoria y firmas de webhook reales. La
pasarela está simulada, así que la primera compra con la API de Stripe hay que hacerla a mano.

## Seguridad

- El navegador solo manda producto, talla y cantidad. Precio, envío, IVA y total los calcula
  el servidor y los vuelve a comprobar la base de datos.
- Las tablas tienen RLS sin políticas: solo entra el servidor.
- Webhooks con firma verificada; pedidos, emails y facturas no se duplican si algo se repite.
- Los enlaces de «Mi pedido» van firmados, y sus páginas no se guardan en caché.
- Los registros no llevan datos personales ni de tarjeta.
- Los importes de un pedido, sus líneas y las facturas no se pueden modificar después: un
  error en una factura se corrige con otra rectificativa.

## Google Shopping

`/feeds/google-shopping.xml` da los productos a la sección gratuita de Google. Está vacío hasta
que la web cobra. Al abrir:

1. Crear la cuenta en Merchant Center y verificar `www.motokass.com`.
2. Añadir el listado con esa dirección y lectura diaria.
3. Poner **allí** el envío (4,95 €, gratis desde 99 €, solo Península) y las devoluciones
   (30 días): el listado no los lleva porque no puede decir «solo Península».

Rellenar el código de barras de cada talla ayuda a que Google reconozca el producto.

## Qué no incluye

- Etiquetas del transportista: se hacen en su web y en el panel se apunta el seguimiento.
- Códigos promocionales y pago a plazos.
- Límite de peticiones compartido entre servidores: hoy cada uno lleva su cuenta.
