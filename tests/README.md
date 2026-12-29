# Tests

```bash
npm test                      # todos, una vez
npm run test:watch            # al guardar
npx vitest run tests/unit     # solo una carpeta
```

No necesitan red, claves ni base de datos: PostgreSQL corre en memoria (PGlite) con las mismas
migraciones de `supabase/migrations/`.

| Carpeta | Qué comprueba |
|---|---|
| `unit/` | Reglas sin interfaz: precios, stock, plazos de entrega, tallas, formularios, emails, facturas, panel y asistente |
| `components/` | Los componentes de React como los usa una persona: checkout, ficha, filtros, cambios y devoluciones, editor de productos |
| `db/` | Las funciones SQL de verdad: reservar la última unidad, pagos repetidos, devoluciones, numeración de facturas y permisos |
| `helpers/` · `db/pglite.ts` | Pedidos de ejemplo y arranque de la base de datos |

Dos que conviene conocer:

- `unit/catalogo.test.ts` revisa los JSON de Rieju y Sherco: falla si falta un dato o dos motos
  acaban con la misma dirección.
- `unit/admin.test.ts` falla si una página nueva de `/admin` no comprueba la sesión.

Los de `db/` son los más lentos (unos 20 segundos). Stripe, Resend y Groq están simulados; las
firmas de los webhooks son reales.

## Al añadir uno

- Los módulos se importan con `@/`, que apunta a `src/`.
- Una migración nueva se añade a la lista de `db/pglite.ts`.
- vitest no entiende `astro:content`: si lo que pruebas llega hasta el buscador, simula
  `@/lib/catalog/search-index`.
- `formatPrice` separa el importe del «€» con un espacio que no se parte (U+00A0).
