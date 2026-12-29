# MOTOKASS

Web, tienda online y panel de gestión de **MOTOKASS**, distribuidor oficial de Rieju y Sherco
en Ávila: motos, equipamiento, recambios y taller.

[www.motokass.com](https://www.motokass.com)

## Qué hay

| Parte | Qué hace |
|---|---|
| **Tienda** | Equipamiento por categoría, uso y marca; tallas con recomendación; stock real; carrito y pago en una página |
| **Motos** | Catálogo Rieju y Sherco con filtros y ficha; reserva con señal de las que están en la tienda (apagada) |
| **Recambios** | Se buscan por moto y año |
| **Taller** | Tarifas, cita previa y montaje de lo que se compra |
| **Posventa** | Mi pedido, seguimiento, factura, cambio de talla, devolución y desistimiento |
| **Ayuda** | Búsqueda que perdona erratas, asistente con los datos de la tienda, WhatsApp |
| **Panel** (`/admin`) | Pedidos, productos, stock con la cámara, devoluciones, motos, citas, facturas y opiniones |

El **pago online está apagado** hasta completar lo que falta del negocio. Mientras tanto, los
pedidos se cierran por WhatsApp. `/admin/ajustes` dice qué falta.

## Tecnología

Astro 5 (SSR) con islas de React 19 y TypeScript, CSS propio, Supabase (PostgreSQL), Stripe
Checkout, Resend, Groq y Vercel.

## Empezar

```bash
npm install
cp .env.example .env   # y rellenar los valores
npm run dev            # http://localhost:4321
```

Sin base de datos, `npm run dev` enseña productos de demostración marcados con `[DEMO]`.

**Base de datos:** ejecutar en el SQL Editor de Supabase los archivos de `supabase/migrations/`,
por orden de fecha. Cuidado con las claves reales en `.env`: los formularios, los emails y el
panel funcionan de verdad también en local.

| Comando | Para qué |
|---|---|
| `npm test` | Tests, con PostgreSQL en memoria. No necesitan red ni claves |
| `npx astro check` | Tipos, también en los `.astro` |
| `npm run build` | Compilar como en Vercel |

## Carpetas

```
src/
├── pages/         rutas: la web, /admin y /api
├── components/    piezas de la web, la tienda (commerce/) y el panel (admin/)
├── layouts/       MainLayout (web) y AdminLayout (panel)
├── lib/
│   ├── catalog/   productos, motos, tallas, búsqueda
│   ├── commerce/  configuración de la tienda, checkout, pedidos, devoluciones, facturas
│   ├── admin/     lo que usa el panel
│   ├── ai/        asistente y borradores del blog
│   └── email/ · legal/ · pdf/
├── resources/     catálogos de Rieju y Sherco (JSON)
└── styles/        colores, tipografía y piezas comunes
supabase/migrations/   base de datos, por orden de fecha
tests/                 unit/ · components/ · db/
docs/                  documentación
```

Dos archivos mandan sobre el resto:

- `src/lib/site.ts`: datos del negocio (dirección, teléfono, horario).
- `src/lib/commerce/store-config.ts`: envío, plazos, devoluciones e interruptores de la tienda.
  La web, los emails, las condiciones de venta y el asistente leen de ahí.

**Regla del proyecto:** no se inventan productos, precios, reseñas ni políticas. Lo que no está
confirmado no se enseña.

## Documentación

- [Subir un producto y venderlo](docs/guia-subir-producto.html): para el día a día de la tienda.
- [Pagos, pedidos y posventa](docs/checkout-pagos.md): cómo funciona y qué falta para abrir.
- [Arquitectura](docs/arquitectura.html) y [pasarela de pago](docs/pasarela-pago.html), en detalle.
- [Herramientas](docs/herramientas.html): accesos a Vercel, Supabase, Resend…
- [Tests](tests/README.md).

## Ramas

| Rama | Qué es |
|---|---|
| `main` | Producción: cada push se publica en www.motokass.com |
| `develop` | Integración: cada push crea una vista previa en Vercel |

Las vistas previas usan hoy **la misma base de datos** que producción: lo que se cambie en su
panel se cambia de verdad. Cómo separarlas está en [checkout-pagos.md](docs/checkout-pagos.md).

---

Proyecto privado · © 2026 MOTOKASS · Todos los derechos reservados.
