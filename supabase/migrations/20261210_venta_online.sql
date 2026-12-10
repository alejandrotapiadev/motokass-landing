-- ============================================================
-- Preparación de la venta online (plan 2027)
-- Ejecutar en Supabase SQL Editor DESPUÉS de 20260928_equipment.sql
-- y 20260929_orders.sql. Es idempotente: se puede ejecutar dos veces.
--
--   1. Peso y medidas de la caja de cada producto (cotizar envíos).
--   2. Datos de envío del pedido: transportista, nº de seguimiento.
--   3. Funciones del panel /admin/pedidos (solo service_role).
--   4. Citas: el motivo «prueba» (prueba de moto) es válido.
-- ============================================================

-- ---------- 1. Peso y medidas de envío ----------
ALTER TABLE equipment_products
  ADD COLUMN IF NOT EXISTS weight_grams      INTEGER      CHECK (weight_grams IS NULL OR weight_grams > 0),
  ADD COLUMN IF NOT EXISTS package_length_cm NUMERIC(5,1) CHECK (package_length_cm IS NULL OR package_length_cm > 0),
  ADD COLUMN IF NOT EXISTS package_width_cm  NUMERIC(5,1) CHECK (package_width_cm IS NULL OR package_width_cm > 0),
  ADD COLUMN IF NOT EXISTS package_height_cm NUMERIC(5,1) CHECK (package_height_cm IS NULL OR package_height_cm > 0);

COMMENT ON COLUMN equipment_products.weight_grams IS 'Peso real del producto embalado, en gramos';
COMMENT ON COLUMN equipment_products.package_length_cm IS 'Caja de envío: largo (cm). Peso volumétrico Correos = L×A×Al/6000';

-- ---------- 2. Seguimiento del envío ----------
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS carrier          TEXT CHECK (carrier IS NULL OR length(carrier) <= 60),
  ADD COLUMN IF NOT EXISTS tracking_number  TEXT CHECK (tracking_number IS NULL OR length(tracking_number) <= 80),
  ADD COLUMN IF NOT EXISTS tracking_url     TEXT CHECK (tracking_url IS NULL OR tracking_url ~ '^https://'),
  ADD COLUMN IF NOT EXISTS shipped_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_at     TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS orders_fulfillment_idx ON orders (fulfillment_status, paid_at DESC) WHERE status IN ('paid','completed');

-- ---------- 3. Panel de pedidos ----------

-- Listado paginado con sus líneas.
--   p_filter: 'to_ship'   pagados sin enviar ni entregar
--             'attention' requieren revisión manual
--             'shipped'   enviados o listos para recoger
--             'done'      entregados / completados
--             'pending'   pendientes de pago
--             'all'       todos
CREATE OR REPLACE FUNCTION admin_list_orders(p_filter TEXT DEFAULT 'to_ship', p_limit INTEGER DEFAULT 25, p_offset INTEGER DEFAULT 0)
RETURNS JSONB AS $$
  WITH f AS (
    SELECT o.* FROM orders o
    WHERE CASE COALESCE(p_filter, 'to_ship')
      WHEN 'to_ship'   THEN o.status = 'paid' AND o.fulfillment_status IN ('unfulfilled','preparing')
      WHEN 'attention' THEN o.requires_attention
      WHEN 'shipped'   THEN o.status IN ('paid','completed') AND o.fulfillment_status IN ('shipped','ready_for_pickup')
      WHEN 'done'      THEN o.fulfillment_status = 'delivered' OR o.status IN ('completed','refunded')
      WHEN 'pending'   THEN o.status = 'pending'
      ELSE TRUE
    END
  ), page AS (
    SELECT * FROM f
    ORDER BY COALESCE(paid_at, created_at) DESC, id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'orders', COALESCE((
      SELECT jsonb_agg(
        to_jsonb(p) - 'access_token_hash' - 'idempotency_key' - 'stripe_checkout_url'
        || jsonb_build_object('items', COALESCE((
          SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id) FROM order_items i WHERE i.order_id = p.id
        ), '[]'::JSONB))
        ORDER BY COALESCE(p.paid_at, p.created_at) DESC, p.id
      ) FROM page p
    ), '[]'::JSONB)
  );
$$ LANGUAGE sql STABLE;

-- Cambia el estado de preparación/envío. Las transiciones válidas las impone
-- orders_guard(); al entregar, el pedido pasa a 'completed'.
-- Devuelve { ok, changed, error?, fulfillment_status, order_number }.
CREATE OR REPLACE FUNCTION admin_update_order_fulfillment(
  p_order_id UUID,
  p_status TEXT,
  p_carrier TEXT DEFAULT NULL,
  p_tracking_number TEXT DEFAULT NULL,
  p_tracking_url TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  o orders%ROWTYPE;
  v_carrier  TEXT := NULLIF(btrim(p_carrier), '');
  v_tracking TEXT := NULLIF(btrim(p_tracking_number), '');
  v_url      TEXT := NULLIF(btrim(p_tracking_url), '');
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'not_found');
  END IF;
  IF p_status NOT IN ('unfulfilled','preparing','shipped','ready_for_pickup','delivered') THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'invalid_status');
  END IF;
  IF o.status NOT IN ('paid','completed') OR o.payment_status NOT IN ('paid','partially_refunded') THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'not_paid');
  END IF;
  IF p_status = 'shipped' AND o.delivery_method <> 'shipping' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'pickup_order');
  END IF;
  IF p_status = 'ready_for_pickup' AND o.delivery_method <> 'pickup' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'shipping_order');
  END IF;
  IF v_url IS NOT NULL AND v_url !~ '^https://' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'invalid_tracking_url');
  END IF;

  IF p_status = o.fulfillment_status
     AND COALESCE(v_carrier, o.carrier) IS NOT DISTINCT FROM o.carrier
     AND COALESCE(v_tracking, o.tracking_number) IS NOT DISTINCT FROM o.tracking_number
     AND COALESCE(v_url, o.tracking_url) IS NOT DISTINCT FROM o.tracking_url THEN
    RETURN jsonb_build_object('ok', TRUE, 'changed', FALSE, 'fulfillment_status', o.fulfillment_status, 'order_number', o.order_number);
  END IF;

  BEGIN
    UPDATE orders SET
      fulfillment_status = p_status,
      status          = CASE WHEN p_status = 'delivered' AND status = 'paid' THEN 'completed' ELSE status END,
      carrier         = COALESCE(v_carrier, carrier),
      tracking_number = COALESCE(v_tracking, tracking_number),
      tracking_url    = COALESCE(v_url, tracking_url),
      shipped_at      = CASE WHEN p_status IN ('shipped','ready_for_pickup') AND shipped_at IS NULL THEN NOW() ELSE shipped_at END,
      delivered_at    = CASE WHEN p_status = 'delivered' AND delivered_at IS NULL THEN NOW() ELSE delivered_at END
    WHERE id = p_order_id;
  EXCEPTION WHEN raise_exception THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'invalid_transition');
  END;

  INSERT INTO order_events (order_id, type, data) VALUES (p_order_id, 'fulfillment_updated', jsonb_build_object(
    'from', o.fulfillment_status, 'to', p_status, 'carrier', v_carrier, 'tracking_number', v_tracking
  ));

  RETURN jsonb_build_object('ok', TRUE, 'changed', TRUE, 'fulfillment_status', p_status, 'order_number', o.order_number);
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_list_orders(text, integer, integer)',
    'admin_update_order_fulfillment(uuid, text, text, text, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

-- ---------- 4. Citas: motivo «prueba» ----------
-- La tabla citas se creó a mano (ver README). Si tiene un CHECK sobre motivo
-- se sustituye por uno que admite todos los motivos del formulario
-- (src/lib/validacion.ts → MOTIVOS_CITA). NOT VALID: no revisa citas antiguas.
DO $$
DECLARE
  c RECORD;
BEGIN
  IF to_regclass('public.citas') IS NULL THEN
    RETURN;
  END IF;
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.citas'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%motivo%'
  LOOP
    EXECUTE format('ALTER TABLE public.citas DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.citas ADD CONSTRAINT citas_motivo_check
    CHECK (motivo IN ('mantenimiento','revision','reparacion','diagnostico','prueba','otro')) NOT VALID;
END $$;
