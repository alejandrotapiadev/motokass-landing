-- ============================================================
-- Posventa 2027: seguimiento, cambios, desistimiento, opiniones y facturas
-- Ejecutar DESPUÉS de 20261228_catalogo_2027.sql. Idempotente.
-- Si se vuelve a ejecutar 20260929_orders.sql, ejecutar esta otra vez.
--
--   1. Datos nuevos del pedido (entrega prometida, preparación, factura).
--   2. Avisos por email: cada uno sale una sola vez.
--   3. Opiniones: solo de quien compró; la nota del producto se recalcula.
--   4. Cambios, devoluciones, problemas y desistimientos.
--   5. Facturas con numeración correlativa y sin huecos.
--   6. Panel: búsqueda de pedidos, contadores y preparación.
--
-- Seguridad: igual que en pedidos. RLS sin políticas y funciones solo para
-- service_role: el navegador nunca habla directamente con estas tablas.
-- ============================================================

-- ---------- 1. Pedido ----------
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS promised_from        DATE,
  ADD COLUMN IF NOT EXISTS promised_to          DATE,
  ADD COLUMN IF NOT EXISTS terms_version        TEXT CHECK (terms_version IS NULL OR length(terms_version) <= 40),
  -- Identificador anónimo de analítica; solo llega si el cliente aceptó medir
  ADD COLUMN IF NOT EXISTS analytics_client_id  TEXT CHECK (analytics_client_id IS NULL OR length(analytics_client_id) <= 60),
  ADD COLUMN IF NOT EXISTS checked_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS packed_at            TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS package_type         TEXT CHECK (package_type IS NULL OR package_type IN ('sobre','caja-m','caja-l','otra')),
  ADD COLUMN IF NOT EXISTS internal_note        TEXT CHECK (internal_note IS NULL OR length(internal_note) <= 1000),
  -- «Te lo montamos»: {day, hour, vehicle} elegidos al comprar
  ADD COLUMN IF NOT EXISTS fitting              JSONB;

-- create_checkout_order() pasa a guardar también los datos nuevos. La función
-- original se conserva como _create_checkout_order_base.
DO $$
BEGIN
  IF to_regprocedure('_create_checkout_order_base(jsonb,jsonb)') IS NULL THEN
    ALTER FUNCTION create_checkout_order(JSONB, JSONB) RENAME TO _create_checkout_order_base;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION create_checkout_order(p_order JSONB, p_items JSONB) RETURNS JSONB AS $$
DECLARE
  r JSONB;
BEGIN
  r := _create_checkout_order_base(p_order, p_items);
  IF NOT COALESCE((r->>'existing')::BOOLEAN, FALSE) THEN
    UPDATE orders SET
      billing_address     = NULLIF(p_order->'billing_address', 'null'::JSONB),
      promised_from       = NULLIF(p_order->>'promised_from', '')::DATE,
      promised_to         = NULLIF(p_order->>'promised_to', '')::DATE,
      terms_version       = NULLIF(p_order->>'terms_version', ''),
      analytics_client_id = NULLIF(p_order->>'analytics_client_id', ''),
      fitting             = NULLIF(p_order->'fitting', 'null'::JSONB)
    WHERE id = (r->>'order_id')::UUID;
  END IF;
  RETURN r;
END;
$$ LANGUAGE plpgsql;

-- El checkout también necesita saber qué artículos se piden a la marca y cuáles se pueden montar.
CREATE OR REPLACE FUNCTION get_checkout_catalog(p_product_ids UUID[]) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'brand', p.brand, 'sku', p.sku, 'price', p.price,
    'stock', p.stock, 'active', p.active, 'images', to_jsonb(p.images), 'lead_days', p.supplier_lead_days, 'category', p.category,
    'variants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'sku', v.sku, 'color', v.color,
                                          'size', v.size, 'stock', v.stock, 'price', v.price))
        FROM equipment_variants v WHERE v.product_id = p.id), '[]'::JSONB)
  )), '[]'::JSONB)
  FROM equipment_products p
  WHERE p.id = ANY(p_product_ids);
$$ LANGUAGE sql STABLE;

-- Texto comparable: sin tildes ni mayúsculas
CREATE OR REPLACE FUNCTION _plain(t TEXT) RETURNS TEXT AS $$
  SELECT translate(lower(COALESCE(t, '')), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc');
$$ LANGUAGE sql IMMUTABLE;

-- Pedido por número y email (los dos tienen que coincidir). Admite el número
-- sin guiones, en minúsculas o sin «MK».
CREATE OR REPLACE FUNCTION find_customer_order(p_number TEXT, p_email TEXT) RETURNS UUID AS $$
  SELECT o.id FROM orders o
   WHERE regexp_replace(o.order_number, '[^A-Z0-9]', '', 'g') =
         'MK' || regexp_replace(regexp_replace(upper(COALESCE(p_number, '')), '[^A-Z0-9]', '', 'g'), '^MK', '')
     AND lower(o.customer_email) = lower(btrim(p_email))
   LIMIT 1;
$$ LANGUAGE sql STABLE;

-- El cliente puede corregir la dirección mientras no se haya empezado a
-- preparar; la tienda, hasta que sale.
CREATE OR REPLACE FUNCTION update_order_address(p_order_id UUID, p_address JSONB, p_phone TEXT DEFAULT NULL, p_from_panel BOOLEAN DEFAULT FALSE) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE orders SET shipping_address = p_address, customer_phone = COALESCE(NULLIF(btrim(p_phone), ''), customer_phone)
   WHERE id = p_order_id AND delivery_method = 'shipping' AND status = 'paid'
     AND CASE WHEN p_from_panel THEN fulfillment_status IN ('unfulfilled','preparing') ELSE fulfillment_status = 'unfulfilled' AND checked_at IS NULL END;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  INSERT INTO order_events (order_id, type) VALUES (p_order_id, 'address_updated');
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION get_order_events(p_order_id UUID) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('type', e.type, 'data', e.data, 'created_at', e.created_at) ORDER BY e.created_at, e.id), '[]'::JSONB)
    FROM order_events e WHERE e.order_id = p_order_id;
$$ LANGUAGE sql STABLE;

-- ---------- 2. Avisos por email ----------
CREATE TABLE IF NOT EXISTS order_notices (
  order_id  UUID         NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  kind      TEXT         NOT NULL CHECK (length(kind) BETWEEN 2 AND 40),
  sent_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (order_id, kind)
);

-- true solo para quien lo reclama primero: ese es quien lo envía.
CREATE OR REPLACE FUNCTION claim_order_notice(p_order_id UUID, p_kind TEXT) RETURNS BOOLEAN AS $$
BEGIN
  INSERT INTO order_notices (order_id, kind) VALUES (p_order_id, p_kind) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION release_order_notice(p_order_id UUID, p_kind TEXT) RETURNS VOID AS $$
  DELETE FROM order_notices WHERE order_id = p_order_id AND kind = p_kind;
$$ LANGUAGE sql VOLATILE;

-- ---------- 3. Opiniones ----------
CREATE TABLE IF NOT EXISTS product_reviews (
  id             UUID         DEFAULT gen_random_uuid() PRIMARY KEY,
  product_id     UUID         NOT NULL REFERENCES equipment_products(id) ON DELETE CASCADE,
  order_id       UUID         NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  -- Una opinión por artículo comprado
  order_item_id  UUID         UNIQUE NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  rating         INTEGER      NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title          TEXT         CHECK (title IS NULL OR length(title) <= 80),
  body           TEXT         CHECK (body IS NULL OR length(body) <= 2000),
  fit            TEXT         CHECK (fit IS NULL OR fit IN ('small','exact','large')),
  size           TEXT,
  author_name    TEXT         NOT NULL CHECK (length(author_name) BETWEEN 1 AND 40),
  status         TEXT         NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  -- Una mala nota no es motivo: solo se puede rechazar por estas razones
  reject_reason  TEXT         CHECK (reject_reason IS NULL OR reject_reason IN ('insults','personal_data','not_about_product','illegal')),
  reply          TEXT         CHECK (reply IS NULL OR length(reply) <= 1000),
  reply_at       TIMESTAMPTZ,
  published_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT product_reviews_reject_needs_reason CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS product_reviews_product_idx ON product_reviews (product_id, published_at DESC) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS product_reviews_pending_idx ON product_reviews (created_at) WHERE status = 'pending';

-- La nota y el tallaje de la ficha salen solo de opiniones publicadas.
CREATE OR REPLACE FUNCTION product_reviews_recalc() RETURNS TRIGGER AS $$
DECLARE
  v_product UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.product_id ELSE NEW.product_id END;
BEGIN
  UPDATE equipment_products p SET
    rating = s.avg_rating, review_count = s.n, fit_small = s.fs, fit_exact = s.fe, fit_large = s.fl
  FROM (
    SELECT round(avg(rating), 1) AS avg_rating, count(*)::INTEGER AS n,
           (count(*) FILTER (WHERE fit = 'small'))::INTEGER AS fs,
           (count(*) FILTER (WHERE fit = 'exact'))::INTEGER AS fe,
           (count(*) FILTER (WHERE fit = 'large'))::INTEGER AS fl
      FROM product_reviews WHERE product_id = v_product AND status = 'published'
  ) s WHERE p.id = v_product;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS product_reviews_recalc ON product_reviews;
CREATE TRIGGER product_reviews_recalc
  AFTER INSERT OR UPDATE OR DELETE ON product_reviews
  FOR EACH ROW EXECUTE FUNCTION product_reviews_recalc();

-- Devuelve 'created', 'exists', 'not_allowed' (aún no lo ha recibido) o 'not_found'.
CREATE OR REPLACE FUNCTION submit_review(p JSONB) RETURNS TEXT AS $$
DECLARE
  i order_items%ROWTYPE;
  o orders%ROWTYPE;
BEGIN
  SELECT * INTO i FROM order_items WHERE id = (p->>'order_item_id')::UUID AND order_id = (p->>'order_id')::UUID;
  IF NOT FOUND OR i.product_id IS NULL THEN RETURN 'not_found'; END IF;
  SELECT * INTO o FROM orders WHERE id = i.order_id;
  IF o.paid_at IS NULL OR NOT (o.fulfillment_status = 'delivered' OR (o.fulfillment_status = 'shipped' AND o.shipped_at < NOW() - INTERVAL '1 day')) THEN
    RETURN 'not_allowed';
  END IF;
  INSERT INTO product_reviews (product_id, order_id, order_item_id, rating, title, body, fit, size, author_name)
  VALUES (i.product_id, i.order_id, i.id, (p->>'rating')::INTEGER, NULLIF(btrim(p->>'title'), ''), NULLIF(btrim(p->>'body'), ''),
          NULLIF(p->>'fit', ''), i.size, btrim(p->>'author_name'))
  ON CONFLICT (order_item_id) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'created' ELSE 'exists' END;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION get_product_reviews(p_product_id UUID, p_limit INTEGER DEFAULT 50) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.published_at DESC), '[]'::JSONB) FROM (
    SELECT id, rating, title, body, fit, size, author_name, reply, reply_at, published_at
      FROM product_reviews WHERE product_id = p_product_id AND status = 'published'
     ORDER BY published_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)
  ) r;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION list_reviewed_items(p_order_id UUID) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(order_item_id), '[]'::JSONB) FROM product_reviews WHERE order_id = p_order_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_list_reviews(p_status TEXT DEFAULT 'pending', p_limit INTEGER DEFAULT 30, p_offset INTEGER DEFAULT 0) RETURNS JSONB AS $$
  WITH f AS (SELECT * FROM product_reviews WHERE p_status = 'all' OR status = COALESCE(p_status, 'pending')),
  page AS (
    SELECT f.*, p.name AS product_name, p.brand AS product_brand, p.slug AS product_slug, p.category AS product_category, o.order_number
      FROM f JOIN equipment_products p ON p.id = f.product_id JOIN orders o ON o.id = f.order_id
     ORDER BY f.created_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM f), 'reviews', COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at DESC) FROM page), '[]'::JSONB));
$$ LANGUAGE sql STABLE;

--   p_action: 'publish' | 'reject' (con motivo) | 'reply'
CREATE OR REPLACE FUNCTION admin_moderate_review(p_id UUID, p_action TEXT, p_reason TEXT DEFAULT NULL, p_reply TEXT DEFAULT NULL) RETURNS BOOLEAN AS $$
BEGIN
  IF p_action = 'publish' THEN
    UPDATE product_reviews SET status = 'published', reject_reason = NULL, published_at = COALESCE(published_at, NOW()) WHERE id = p_id;
  ELSIF p_action = 'reject' THEN
    UPDATE product_reviews SET status = 'rejected', reject_reason = p_reason WHERE id = p_id;
  ELSIF p_action = 'reply' THEN
    UPDATE product_reviews SET reply = NULLIF(btrim(p_reply), ''), reply_at = CASE WHEN NULLIF(btrim(p_reply), '') IS NULL THEN NULL ELSE NOW() END WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'invalid_action';
  END IF;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

-- ---------- 4. Cambios, devoluciones y desistimientos ----------
CREATE SEQUENCE IF NOT EXISTS return_number_seq START 1;
CREATE OR REPLACE FUNCTION next_return_number() RETURNS TEXT AS $$
  SELECT 'CD-' || to_char(NOW() AT TIME ZONE 'Europe/Madrid', 'YYYY') || '-' || lpad(nextval('return_number_seq')::TEXT, 5, '0');
$$ LANGUAGE sql VOLATILE;

CREATE TABLE IF NOT EXISTS return_requests (
  id               UUID          DEFAULT gen_random_uuid() PRIMARY KEY,
  request_number   TEXT          UNIQUE NOT NULL DEFAULT next_return_number(),
  kind             TEXT          NOT NULL CHECK (kind IN ('exchange','refund','problem','withdrawal')),
  status           TEXT          NOT NULL DEFAULT 'requested'
                     CHECK (status IN ('requested','label_sent','received','completed','rejected','cancelled')),
  -- NULL: desistimiento con un número que no encontramos. Se registra igual.
  order_id         UUID          REFERENCES orders(id) ON DELETE RESTRICT,
  typed_order      TEXT          CHECK (typed_order IS NULL OR length(typed_order) <= 40),
  -- ¿El email coincide con el del pedido? (en un desistimiento puede ser otro)
  email_matches    BOOLEAN       NOT NULL DEFAULT TRUE,
  customer_name    TEXT          NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 120),
  customer_email   TEXT          NOT NULL CHECK (length(customer_email) BETWEEN 3 AND 254),
  reason           TEXT          CHECK (reason IS NULL OR reason IN ('small','large','unexpected','damaged','wrong_item','defective','other')),
  details          TEXT          CHECK (details IS NULL OR length(details) <= 1000),
  method           TEXT          CHECK (method IS NULL OR method IN ('label','own','store','before_shipping')),
  label_cost       NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (label_cost >= 0),
  inspection       TEXT          CHECK (inspection IS NULL OR inspection IN ('ok','used','damaged')),
  inspection_note  TEXT          CHECK (inspection_note IS NULL OR length(inspection_note) <= 500),
  refund_amount    NUMERIC(10,2) CHECK (refund_amount IS NULL OR refund_amount >= 0),
  stripe_refund_id TEXT,
  carrier          TEXT          CHECK (carrier IS NULL OR length(carrier) <= 60),
  tracking_number  TEXT          CHECK (tracking_number IS NULL OR length(tracking_number) <= 80),
  tracking_url     TEXT          CHECK (tracking_url IS NULL OR tracking_url ~ '^https://'),
  admin_note       TEXT          CHECK (admin_note IS NULL OR length(admin_note) <= 1000),
  receipt_sent_at  TIMESTAMPTZ,
  received_at      TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  CONSTRAINT return_requests_order_required CHECK (kind = 'withdrawal' OR order_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS return_requests_order_idx ON return_requests (order_id);
CREATE INDEX IF NOT EXISTS return_requests_open_idx  ON return_requests (created_at) WHERE status IN ('requested','label_sent','received');

CREATE TABLE IF NOT EXISTS return_items (
  id              UUID     DEFAULT gen_random_uuid() PRIMARY KEY,
  request_id      UUID     NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  order_item_id   UUID     NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  quantity        INTEGER  NOT NULL CHECK (quantity > 0),
  new_variant_id  UUID     REFERENCES equipment_variants(id) ON DELETE SET NULL,
  new_size        TEXT,
  -- La talla nueva está apartada (ya descontada del stock)
  reserved        BOOLEAN  NOT NULL DEFAULT FALSE,
  restocked       BOOLEAN  NOT NULL DEFAULT FALSE,
  UNIQUE (request_id, order_item_id)
);
CREATE INDEX IF NOT EXISTS return_items_item_idx ON return_items (order_item_id);

DROP TRIGGER IF EXISTS return_requests_updated_at ON return_requests;
CREATE TRIGGER return_requests_updated_at BEFORE UPDATE ON return_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Las tallas apartadas para un cambio también siguen en la tienda.
CREATE OR REPLACE FUNCTION _reserved_units(p_product_id UUID, p_variant_id UUID) RETURNS INTEGER AS $$
  SELECT (COALESCE((
    SELECT SUM(i.quantity) FROM order_items i JOIN orders o ON o.id = i.order_id
     WHERE i.product_id = p_product_id AND i.variant_id IS NOT DISTINCT FROM p_variant_id AND o.stock_reserved
       AND (o.status = 'pending' OR (o.status = 'paid' AND o.fulfillment_status IN ('unfulfilled','preparing','ready_for_pickup')))
  ), 0) + COALESCE((
    SELECT SUM(r.quantity) FROM return_items r WHERE r.reserved AND p_variant_id IS NOT NULL AND r.new_variant_id = p_variant_id
  ), 0))::INTEGER;
$$ LANGUAGE sql STABLE;

-- Unidades de una línea que aún no están en otra solicitud viva. Un
-- desistimiento con otro email no cuenta hasta que la tienda lo atiende: si no,
-- cualquiera que acierte un número de pedido bloquearía las devoluciones ajenas.
CREATE OR REPLACE FUNCTION _returnable_units(p_item_id UUID) RETURNS INTEGER AS $$
  SELECT i.quantity - COALESCE((
    SELECT SUM(r.quantity)::INTEGER FROM return_items r JOIN return_requests q ON q.id = r.request_id
     WHERE r.order_item_id = i.id AND q.status NOT IN ('rejected','cancelled') AND q.kind <> 'problem'
       AND (q.kind <> 'withdrawal' OR q.email_matches OR q.status <> 'requested')
  ), 0) FROM order_items i WHERE i.id = p_item_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION _return_json(r return_requests) RETURNS JSONB AS $$
  SELECT to_jsonb(r) || jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'order_item_id', x.order_item_id, 'quantity', x.quantity, 'new_variant_id', x.new_variant_id, 'new_size', x.new_size,
        'reserved', x.reserved, 'restocked', x.restocked, 'name', i.product_name_snapshot, 'brand', i.brand_snapshot,
        'variant_name', i.variant_name_snapshot, 'size', i.size, 'image_url', i.image_url, 'unit_price', i.unit_price
      ) ORDER BY i.created_at, i.id) FROM return_items x JOIN order_items i ON i.id = x.order_item_id WHERE x.request_id = r.id), '[]'::JSONB),
    'order', (SELECT jsonb_build_object(
        'id', o.id, 'order_number', o.order_number, 'customer_name', o.customer_name, 'customer_email', o.customer_email, 'customer_phone', o.customer_phone,
        'delivery_method', o.delivery_method, 'status', o.status, 'payment_status', o.payment_status, 'fulfillment_status', o.fulfillment_status,
        'subtotal', o.subtotal, 'shipping_amount', o.shipping_amount, 'total', o.total, 'amount_refunded', o.amount_refunded,
        'paid_at', o.paid_at, 'shipped_at', o.shipped_at, 'delivered_at', o.delivered_at)
      FROM orders o WHERE o.id = r.order_id)
  );
$$ LANGUAGE sql STABLE;

/*
 * Solicitud del cliente desde «Mi pedido».
 * p: { order_id, kind: exchange|refund|problem, reason, details, method, label_cost,
 *      max_days, free_first_exchange, items: [{ order_item_id, quantity, new_variant_id }] }
 *
 * En un cambio la talla nueva se aparta en el momento.
 * Errores: order_not_found, not_allowed, too_late, invalid_items, already_requested,
 *          same_size, size_unavailable
 */
CREATE OR REPLACE FUNCTION create_return_request(p JSONB) RETURNS JSONB AS $$
DECLARE
  o        orders%ROWTYPE;
  i        order_items%ROWTYPE;
  v_kind   TEXT := p->>'kind';
  v_reason TEXT := NULLIF(p->>'reason', '');
  v_method TEXT := NULLIF(p->>'method', '');
  v_since  TIMESTAMPTZ;
  v_cost   NUMERIC(10,2) := 0;
  v_id     UUID;
  v_num    TEXT;
  v_size   TEXT;
  v_stock  INTEGER;
  it       RECORD;
BEGIN
  IF v_kind NOT IN ('exchange','refund','problem') THEN RAISE EXCEPTION 'invalid_items'; END IF;
  SELECT * INTO o FROM orders WHERE id = (p->>'order_id')::UUID FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found'; END IF;
  IF o.status NOT IN ('paid','completed') OR o.payment_status NOT IN ('paid','partially_refunded') THEN RAISE EXCEPTION 'not_allowed'; END IF;

  v_since := COALESCE(o.delivered_at, CASE WHEN o.delivery_method = 'shipping' THEN o.shipped_at + INTERVAL '3 days' END);
  IF o.shipped_at IS NULL AND o.delivered_at IS NULL THEN
    v_method := 'before_shipping';
  ELSIF v_kind <> 'problem' AND v_since IS NOT NULL
        AND (v_since AT TIME ZONE 'Europe/Madrid')::DATE + COALESCE((p->>'max_days')::INTEGER, 30) < (NOW() AT TIME ZONE 'Europe/Madrid')::DATE THEN
    RAISE EXCEPTION 'too_late';
  END IF;

  -- La etiqueta la paga el cliente salvo fallo nuestro o primer cambio de talla
  IF v_method = 'label' AND COALESCE(v_reason, '') NOT IN ('damaged','wrong_item','defective') AND v_kind <> 'problem'
     AND NOT (v_kind = 'exchange' AND COALESCE((p->>'free_first_exchange')::BOOLEAN, FALSE)
              AND NOT EXISTS (SELECT 1 FROM return_requests q WHERE q.order_id = o.id AND q.kind = 'exchange' AND q.status NOT IN ('rejected','cancelled'))) THEN
    v_cost := COALESCE((p->>'label_cost')::NUMERIC, 0);
  END IF;

  IF jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') = 0 THEN RAISE EXCEPTION 'invalid_items'; END IF;

  INSERT INTO return_requests (kind, order_id, typed_order, customer_name, customer_email, reason, details, method, label_cost)
  VALUES (v_kind, o.id, o.order_number, o.customer_name, o.customer_email, v_reason, NULLIF(btrim(p->>'details'), ''), v_method, v_cost)
  RETURNING id, request_number INTO v_id, v_num;

  FOR it IN SELECT * FROM jsonb_to_recordset(p->'items') AS x(order_item_id UUID, quantity INTEGER, new_variant_id UUID) ORDER BY x.new_variant_id NULLS FIRST LOOP
    SELECT * INTO i FROM order_items WHERE id = it.order_item_id AND order_id = o.id;
    IF NOT FOUND OR it.quantity IS NULL OR it.quantity < 1 OR it.quantity > i.quantity THEN RAISE EXCEPTION 'invalid_items'; END IF;
    IF v_kind <> 'problem' AND _returnable_units(i.id) < it.quantity THEN RAISE EXCEPTION 'already_requested'; END IF;

    v_size := NULL;
    IF v_kind = 'exchange' THEN
      IF it.new_variant_id IS NULL OR it.new_variant_id = i.variant_id THEN RAISE EXCEPTION 'same_size'; END IF;
      UPDATE equipment_variants SET stock = stock - it.quantity
       WHERE id = it.new_variant_id AND product_id = i.product_id AND stock >= it.quantity
      RETURNING size, stock INTO v_size, v_stock;
      IF NOT FOUND THEN RAISE EXCEPTION 'size_unavailable'; END IF;
      INSERT INTO stock_movements (product_id, variant_id, size, delta, stock_after, reason, note)
      VALUES (i.product_id, it.new_variant_id, v_size, -it.quantity, v_stock, 'cambio', 'Apartada para ' || v_num);
    END IF;

    INSERT INTO return_items (request_id, order_item_id, quantity, new_variant_id, new_size, reserved)
    VALUES (v_id, i.id, it.quantity, CASE WHEN v_kind = 'exchange' THEN it.new_variant_id END, v_size, v_kind = 'exchange');
  END LOOP;

  INSERT INTO order_events (order_id, type, data) VALUES (o.id, 'return_requested', jsonb_build_object('number', v_num, 'kind', v_kind));
  RETURN jsonb_build_object('id', v_id, 'request_number', v_num);
END;
$$ LANGUAGE plpgsql;

/*
 * Desistimiento (art. 106 bis de la Ley de consumidores). Se registra SIEMPRE,
 * aunque el pedido no aparezca: la ley no deja ponerlo más difícil que comprar.
 * p: { name, order_number, email, details }
 */
CREATE OR REPLACE FUNCTION create_withdrawal(p JSONB) RETURNS JSONB AS $$
DECLARE
  o        orders%ROWTYPE;
  q        return_requests%ROWTYPE;
  v_typed  TEXT := left(btrim(p->>'order_number'), 40);
  v_email  TEXT := lower(btrim(p->>'email'));
  v_match  BOOLEAN;
BEGIN
  SELECT * INTO o FROM orders
   WHERE regexp_replace(order_number, '[^A-Z0-9]', '', 'g') = 'MK' || regexp_replace(regexp_replace(upper(v_typed), '[^A-Z0-9]', '', 'g'), '^MK', '')
     AND paid_at IS NOT NULL;
  v_match := o.id IS NOT NULL AND lower(o.customer_email) = v_email;

  -- Doble clic o reenvío: mismo justificante, misma fecha
  SELECT * INTO q FROM return_requests
   WHERE kind = 'withdrawal' AND lower(customer_email) = v_email AND upper(typed_order) = upper(v_typed)
     AND status = 'requested' AND created_at > NOW() - INTERVAL '24 hours'
     AND COALESCE(details, '') = COALESCE(NULLIF(btrim(p->>'details'), ''), '')
   ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('id', q.id, 'request_number', q.request_number, 'created_at', q.created_at, 'order_id', q.order_id, 'email_matches', q.email_matches, 'existing', TRUE);
  END IF;

  INSERT INTO return_requests (kind, order_id, typed_order, email_matches, customer_name, customer_email, details)
  VALUES ('withdrawal', o.id, v_typed, v_match, btrim(p->>'name'), v_email, NULLIF(btrim(p->>'details'), ''))
  RETURNING * INTO q;

  IF o.id IS NOT NULL THEN
    INSERT INTO return_items (request_id, order_item_id, quantity)
    SELECT q.id, i.id, _returnable_units(i.id) FROM order_items i WHERE i.order_id = o.id AND _returnable_units(i.id) > 0;
    INSERT INTO order_events (order_id, type, data) VALUES (o.id, 'withdrawal', jsonb_build_object('number', q.request_number, 'email_matches', v_match));
    -- Si aún no ha salido, que nadie lo mande
    IF v_match AND o.status = 'paid' AND o.fulfillment_status IN ('unfulfilled','preparing') THEN
      UPDATE orders SET requires_attention = TRUE,
        attention_reason = concat_ws('; ', attention_reason, 'El cliente ha desistido (' || q.request_number || '): no lo envíes')
      WHERE id = o.id;
    END IF;
  END IF;
  RETURN jsonb_build_object('id', q.id, 'request_number', q.request_number, 'created_at', q.created_at, 'order_id', o.id, 'email_matches', v_match, 'existing', FALSE);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION mark_withdrawal_receipt(p_id UUID) RETURNS VOID AS $$
  UPDATE return_requests SET receipt_sent_at = NOW() WHERE id = p_id;
$$ LANGUAGE sql VOLATILE;

-- Justificantes que no salieron (Resend caído): los reintenta la tarea diaria.
CREATE OR REPLACE FUNCTION withdrawals_without_receipt() RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(id ORDER BY created_at), '[]'::JSONB) FROM return_requests
   WHERE kind = 'withdrawal' AND receipt_sent_at IS NULL AND created_at > NOW() - INTERVAL '30 days';
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION get_return_request(p_id UUID) RETURNS JSONB AS $$
  SELECT _return_json(r) FROM return_requests r WHERE r.id = p_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION list_order_returns(p_order_id UUID) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(_return_json(r) ORDER BY r.created_at DESC), '[]'::JSONB) FROM return_requests r WHERE r.order_id = p_order_id;
$$ LANGUAGE sql STABLE;

--   p_filter: 'open' | 'done' | 'all'
CREATE OR REPLACE FUNCTION admin_list_returns(p_filter TEXT DEFAULT 'open', p_query TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 30, p_offset INTEGER DEFAULT 0) RETURNS JSONB AS $$
  WITH f AS (
    SELECT r.* FROM return_requests r
     WHERE CASE COALESCE(p_filter, 'open')
             WHEN 'open' THEN r.status IN ('requested','label_sent','received')
             WHEN 'done' THEN r.status IN ('completed','rejected','cancelled')
             ELSE TRUE END
       AND (NULLIF(btrim(p_query), '') IS NULL
            OR strpos(_plain(concat_ws(' ', r.request_number, r.typed_order, r.customer_name, r.customer_email)), _plain(btrim(p_query))) > 0)
  ), page AS (
    SELECT * FROM f ORDER BY (status IN ('requested','label_sent','received')) DESC, created_at DESC
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM f),
    'returns', COALESCE((SELECT jsonb_agg(_return_json(page::return_requests) ORDER BY (status IN ('requested','label_sent','received')) DESC, created_at DESC) FROM page), '[]'::JSONB));
$$ LANGUAGE sql STABLE;

/*
 * Avanza una solicitud desde el panel.
 *   label_sent  {carrier, tracking_number, tracking_url}
 *   received    {inspection, inspection_note, restock}   restock = vuelve a la venta
 *   completed   {refund_amount, stripe_refund_id, carrier, tracking_number, tracking_url, restock}
 *   rejected / cancelled {admin_note}   se libera la talla apartada
 */
CREATE OR REPLACE FUNCTION admin_update_return(p_id UUID, p_action TEXT, p JSONB DEFAULT '{}') RETURNS JSONB AS $$
DECLARE
  q  return_requests%ROWTYPE;
  it RECORD;
  v_stock INTEGER;
BEGIN
  SELECT * INTO q FROM return_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF NOT (
       (p_action = 'label_sent' AND q.status IN ('requested','label_sent'))
    OR (p_action = 'received'   AND q.status IN ('requested','label_sent'))
    OR (p_action = 'completed'  AND q.status IN ('requested','label_sent','received'))
    OR (p_action = 'rejected'   AND q.status IN ('requested','label_sent','received') AND q.kind <> 'withdrawal')
    OR (p_action = 'cancelled'  AND q.status IN ('requested','label_sent'))
  ) THEN
    RAISE EXCEPTION 'invalid_transition';
  END IF;
  IF p_action = 'rejected' AND NULLIF(btrim(p->>'admin_note'), '') IS NULL THEN RAISE EXCEPTION 'note_required'; END IF;

  IF p_action IN ('received','completed') AND COALESCE((p->>'restock')::BOOLEAN, FALSE) THEN
    FOR it IN SELECT x.id, x.quantity, i.product_id, i.variant_id, i.size FROM return_items x JOIN order_items i ON i.id = x.order_item_id
               WHERE x.request_id = q.id AND NOT x.restocked LOOP
      v_stock := NULL;
      IF it.variant_id IS NOT NULL THEN
        UPDATE equipment_variants SET stock = stock + it.quantity WHERE id = it.variant_id RETURNING stock INTO v_stock;
      ELSIF it.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = it.product_id) THEN
        UPDATE equipment_products SET stock = stock + it.quantity WHERE id = it.product_id RETURNING stock INTO v_stock;
      END IF;
      IF v_stock IS NOT NULL THEN
        INSERT INTO stock_movements (product_id, variant_id, size, delta, stock_after, reason, note)
        VALUES (it.product_id, it.variant_id, it.size, it.quantity, v_stock, 'devolucion', q.request_number);
        UPDATE return_items SET restocked = TRUE WHERE id = it.id;
      END IF;
    END LOOP;
  END IF;

  IF p_action IN ('rejected','cancelled') THEN
    FOR it IN SELECT x.id, x.quantity, x.new_variant_id, x.new_size, i.product_id FROM return_items x JOIN order_items i ON i.id = x.order_item_id
               WHERE x.request_id = q.id AND x.reserved LOOP
      UPDATE equipment_variants SET stock = stock + it.quantity WHERE id = it.new_variant_id RETURNING stock INTO v_stock;
      IF FOUND THEN
        INSERT INTO stock_movements (product_id, variant_id, size, delta, stock_after, reason, note)
        VALUES (it.product_id, it.new_variant_id, it.new_size, it.quantity, v_stock, 'cambio', 'Liberada de ' || q.request_number);
      END IF;
    END LOOP;
  END IF;
  -- Al cerrar, la talla apartada ya ha salido (o se ha liberado arriba)
  IF p_action IN ('completed','rejected','cancelled') THEN
    UPDATE return_items SET reserved = FALSE WHERE request_id = q.id AND reserved;
  END IF;

  UPDATE return_requests SET
    status           = p_action,
    carrier          = COALESCE(NULLIF(btrim(p->>'carrier'), ''), carrier),
    tracking_number  = COALESCE(NULLIF(btrim(p->>'tracking_number'), ''), tracking_number),
    tracking_url     = COALESCE(NULLIF(btrim(p->>'tracking_url'), ''), tracking_url),
    inspection       = COALESCE(NULLIF(p->>'inspection', ''), inspection),
    inspection_note  = COALESCE(NULLIF(btrim(p->>'inspection_note'), ''), inspection_note),
    refund_amount    = COALESCE(NULLIF(p->>'refund_amount', '')::NUMERIC, refund_amount),
    stripe_refund_id = COALESCE(NULLIF(p->>'stripe_refund_id', ''), stripe_refund_id),
    admin_note       = COALESCE(NULLIF(btrim(p->>'admin_note'), ''), admin_note),
    received_at      = CASE WHEN p_action = 'received' THEN NOW() ELSE received_at END,
    completed_at     = CASE WHEN p_action = 'completed' THEN NOW() ELSE completed_at END
  WHERE id = q.id;

  IF q.order_id IS NOT NULL THEN
    INSERT INTO order_events (order_id, type, data) VALUES (q.order_id, 'return_' || p_action, jsonb_build_object('number', q.request_number));
  END IF;
  RETURN (SELECT _return_json(r) FROM return_requests r WHERE r.id = q.id);
END;
$$ LANGUAGE plpgsql;

-- ---------- 5. Facturas ----------
CREATE TABLE IF NOT EXISTS invoice_counters (
  series  TEXT     NOT NULL,
  year    INTEGER  NOT NULL,
  last    INTEGER  NOT NULL DEFAULT 0,
  PRIMARY KEY (series, year)
);

CREATE TABLE IF NOT EXISTS invoices (
  id              UUID          DEFAULT gen_random_uuid() PRIMARY KEY,
  number          TEXT          UNIQUE NOT NULL,
  series          TEXT          NOT NULL,
  year            INTEGER       NOT NULL,
  seq             INTEGER       NOT NULL,
  kind            TEXT          NOT NULL CHECK (kind IN ('simplified','full','rectifying')),
  order_id        UUID          NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  -- Factura que corrige (rectificativa) o que sustituye (canje de un ticket por factura)
  refers_to       UUID          REFERENCES invoices(id) ON DELETE RESTRICT,
  seller          JSONB         NOT NULL,
  buyer           JSONB,
  -- [{ description, quantity, unit_price, total }] con IVA incluido
  lines           JSONB         NOT NULL,
  vat_rate        NUMERIC(5,4)  NOT NULL,
  base            NUMERIC(10,2) NOT NULL,
  vat_amount      NUMERIC(10,2) NOT NULL,
  total           NUMERIC(10,2) NOT NULL,
  regime          TEXT          NOT NULL CHECK (regime IN ('general','recargo_equivalencia')),
  reason          TEXT          CHECK (reason IS NULL OR length(reason) <= 200),
  operation_date  DATE          NOT NULL,
  issued_on       DATE          NOT NULL,
  issued_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE (series, year, seq),
  CONSTRAINT invoices_amounts CHECK (total = base + vat_amount),
  CONSTRAINT invoices_full_needs_buyer CHECK (kind <> 'full' OR buyer IS NOT NULL),
  CONSTRAINT invoices_rectifying_refers CHECK (kind <> 'rectifying' OR refers_to IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_per_order_idx ON invoices (order_id, kind) WHERE kind IN ('simplified','full');
CREATE INDEX IF NOT EXISTS invoices_issued_idx ON invoices (issued_on DESC, seq DESC);

-- Una factura emitida no se toca: se corrige con otra rectificativa.
CREATE OR REPLACE FUNCTION invoices_immutable() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'invoice_immutable';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS invoices_immutable ON invoices;
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_immutable();

-- Siguiente número. La fila del contador queda bloqueada hasta que la factura
-- se guarda, así que no hay huecos ni repetidos aunque se emitan a la vez.
CREATE OR REPLACE FUNCTION _next_invoice(p_series TEXT, OUT o_year INTEGER, OUT o_seq INTEGER, OUT o_number TEXT, OUT o_on DATE) AS $$
BEGIN
  o_on := (NOW() AT TIME ZONE 'Europe/Madrid')::DATE;
  o_year := EXTRACT(YEAR FROM o_on)::INTEGER;
  INSERT INTO invoice_counters (series, year, last) VALUES (p_series, o_year, 1)
  ON CONFLICT (series, year) DO UPDATE SET last = invoice_counters.last + 1
  RETURNING last INTO o_seq;
  o_number := p_series || o_year || '-' || lpad(o_seq::TEXT, 5, '0');
END;
$$ LANGUAGE plpgsql;

/*
 * Emite el ticket (factura simplificada) o la factura completa de un pedido.
 * p: { order_id, kind, series, seller, buyer, vat_rate, regime }
 * Repetir la llamada devuelve la que ya existe. Una completa pedida después
 * del ticket lo sustituye y lo cita.
 * Errores: order_not_found, not_paid, buyer_required
 */
CREATE OR REPLACE FUNCTION issue_invoice(p JSONB) RETURNS JSONB AS $$
DECLARE
  o       orders%ROWTYPE;
  f       invoices%ROWTYPE;
  n       RECORD;
  v_kind  TEXT := p->>'kind';
  v_rate  NUMERIC(5,4) := (p->>'vat_rate')::NUMERIC;
  v_base  NUMERIC(10,2);
  v_lines JSONB;
BEGIN
  IF v_kind NOT IN ('simplified','full') THEN RAISE EXCEPTION 'invalid_kind'; END IF;
  SELECT * INTO o FROM orders WHERE id = (p->>'order_id')::UUID FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found'; END IF;
  IF o.paid_at IS NULL THEN RAISE EXCEPTION 'not_paid'; END IF;

  SELECT * INTO f FROM invoices WHERE order_id = o.id AND kind IN ('full', v_kind) ORDER BY (kind = 'full') DESC LIMIT 1;
  IF FOUND THEN RETURN to_jsonb(f); END IF;
  IF v_kind = 'full' AND COALESCE(jsonb_typeof(p->'buyer'), 'null') <> 'object' THEN RAISE EXCEPTION 'buyer_required'; END IF;

  SELECT jsonb_agg(jsonb_build_object('description', concat_ws(' · ', i.brand_snapshot || ' ' || i.product_name_snapshot, i.variant_name_snapshot),
                                      'quantity', i.quantity, 'unit_price', i.unit_price, 'total', i.subtotal) ORDER BY i.created_at, i.id)
    INTO v_lines FROM order_items i WHERE i.order_id = o.id;
  IF o.shipping_amount > 0 THEN
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('description', 'Gastos de envío', 'quantity', 1, 'unit_price', o.shipping_amount, 'total', o.shipping_amount));
  END IF;
  IF o.discount_amount > 0 THEN
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('description', 'Descuento', 'quantity', 1, 'unit_price', -o.discount_amount, 'total', -o.discount_amount));
  END IF;
  v_base := round(o.total / (1 + v_rate), 2);

  SELECT * INTO n FROM _next_invoice(p->>'series');
  INSERT INTO invoices (number, series, year, seq, kind, order_id, refers_to, seller, buyer, lines, vat_rate, base, vat_amount, total, regime, operation_date, issued_on)
  VALUES (n.o_number, p->>'series', n.o_year, n.o_seq, v_kind, o.id,
          (SELECT id FROM invoices WHERE order_id = o.id AND kind = 'simplified'),
          p->'seller', NULLIF(p->'buyer', 'null'::JSONB), v_lines, v_rate, v_base, o.total - v_base, o.total, p->>'regime',
          (o.paid_at AT TIME ZONE 'Europe/Madrid')::DATE, n.o_on)
  RETURNING * INTO f;
  INSERT INTO order_events (order_id, type, data) VALUES (o.id, 'invoice_issued', jsonb_build_object('number', f.number));
  RETURN to_jsonb(f);
END;
$$ LANGUAGE plpgsql;

/*
 * Rectificativa por un reembolso. p_refunded_total = total devuelto del pedido
 * (acumulado): solo factura lo que falta, así que se puede repetir sin duplicar.
 */
CREATE OR REPLACE FUNCTION issue_rectifying_invoice(p_order_id UUID, p_series TEXT, p_refunded_total NUMERIC, p_reason TEXT) RETURNS JSONB AS $$
DECLARE
  orig    invoices%ROWTYPE;
  f       invoices%ROWTYPE;
  n       RECORD;
  v_total NUMERIC(10,2);
  v_base  NUMERIC(10,2);
BEGIN
  PERFORM 1 FROM orders WHERE id = p_order_id FOR UPDATE;
  SELECT * INTO orig FROM invoices WHERE order_id = p_order_id AND kind IN ('simplified','full') ORDER BY (kind = 'full') DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_total := LEAST(p_refunded_total, orig.total) + COALESCE((SELECT SUM(total) FROM invoices WHERE order_id = p_order_id AND kind = 'rectifying'), 0);
  IF v_total <= 0 THEN RETURN NULL; END IF;
  v_base := round(v_total / (1 + orig.vat_rate), 2);

  SELECT * INTO n FROM _next_invoice(p_series);
  INSERT INTO invoices (number, series, year, seq, kind, order_id, refers_to, seller, buyer, lines, vat_rate, base, vat_amount, total, regime, reason, operation_date, issued_on)
  VALUES (n.o_number, p_series, n.o_year, n.o_seq, 'rectifying', p_order_id, orig.id, orig.seller, orig.buyer,
          jsonb_build_array(jsonb_build_object('description', 'Devolución de la factura ' || orig.number, 'quantity', 1, 'unit_price', -v_total, 'total', -v_total)),
          orig.vat_rate, -v_base, -(v_total - v_base), -v_total, orig.regime, left(p_reason, 200), n.o_on, n.o_on)
  RETURNING * INTO f;
  INSERT INTO order_events (order_id, type, data) VALUES (p_order_id, 'invoice_issued', jsonb_build_object('number', f.number));
  RETURN to_jsonb(f);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION get_order_invoices(p_order_id UUID) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(f) || jsonb_build_object('refers_number', (SELECT g.number FROM invoices g WHERE g.id = f.refers_to)) ORDER BY f.issued_at, f.seq), '[]'::JSONB)
    FROM invoices f WHERE f.order_id = p_order_id;
$$ LANGUAGE sql STABLE;

-- Pedidos pagados sin ticket ni factura: se emiten desde el panel en cuanto se
-- pueden emitir (nombre del titular y régimen de IVA confirmados).
CREATE OR REPLACE FUNCTION orders_without_invoice(p_limit INTEGER DEFAULT 50) RETURNS JSONB AS $$
  SELECT jsonb_build_object('total', count(*), 'ids', COALESCE(jsonb_agg(x.id ORDER BY x.n) FILTER (WHERE x.n <= LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)), '[]'::JSONB))
    FROM (SELECT o.id, row_number() OVER (ORDER BY o.paid_at, o.id) AS n FROM orders o
           WHERE o.paid_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM invoices f WHERE f.order_id = o.id AND f.kind IN ('simplified','full'))) x;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_list_invoices(p_from DATE, p_to DATE, p_limit INTEGER DEFAULT 100, p_offset INTEGER DEFAULT 0) RETURNS JSONB AS $$
  WITH f AS (SELECT * FROM invoices WHERE issued_on BETWEEN p_from AND p_to),
  page AS (
    SELECT f.*, o.order_number, (SELECT g.number FROM invoices g WHERE g.id = f.refers_to) AS refers_number
      FROM f JOIN orders o ON o.id = f.order_id
     ORDER BY f.issued_at DESC, f.seq DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 2000) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'count', (SELECT count(*) FROM f),
    -- Un ticket sustituido por factura completa no suma dos veces
    'base', (SELECT COALESCE(SUM(base), 0) FROM f WHERE NOT EXISTS (SELECT 1 FROM invoices g WHERE g.kind = 'full' AND g.refers_to = f.id)),
    'vat', (SELECT COALESCE(SUM(vat_amount), 0) FROM f WHERE NOT EXISTS (SELECT 1 FROM invoices g WHERE g.kind = 'full' AND g.refers_to = f.id)),
    'total', (SELECT COALESCE(SUM(total), 0) FROM f WHERE NOT EXISTS (SELECT 1 FROM invoices g WHERE g.kind = 'full' AND g.refers_to = f.id)),
    'invoices', COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY issued_at DESC, seq DESC) FROM page), '[]'::JSONB)
  );
$$ LANGUAGE sql STABLE;

-- ---------- 6. Panel ----------
-- Se amplía admin_list_orders con búsqueda. Llamarla con los tres parámetros
-- de siempre sigue funcionando.
DROP FUNCTION IF EXISTS admin_list_orders(TEXT, INTEGER, INTEGER);
CREATE OR REPLACE FUNCTION admin_list_orders(
  p_filter TEXT DEFAULT 'to_ship', p_limit INTEGER DEFAULT 25, p_offset INTEGER DEFAULT 0, p_query TEXT DEFAULT NULL
) RETURNS JSONB AS $$
  WITH q AS (
    SELECT _plain(btrim(COALESCE(p_query, ''))) AS text, regexp_replace(COALESCE(p_query, ''), '\D', '', 'g') AS digits
  ), f AS (
    SELECT o.* FROM orders o, q
     WHERE CASE COALESCE(p_filter, 'to_ship')
             WHEN 'to_ship'   THEN o.status = 'paid' AND o.fulfillment_status IN ('unfulfilled','preparing')
             WHEN 'attention' THEN o.requires_attention
             WHEN 'transit'   THEN o.status IN ('paid','completed') AND o.fulfillment_status = 'shipped'
             WHEN 'pickup'    THEN o.status IN ('paid','completed') AND o.fulfillment_status = 'ready_for_pickup'
             WHEN 'shipped'   THEN o.status IN ('paid','completed') AND o.fulfillment_status IN ('shipped','ready_for_pickup')
             WHEN 'done'      THEN o.fulfillment_status = 'delivered' OR o.status IN ('completed','refunded')
             WHEN 'pending'   THEN o.status = 'pending'
             ELSE TRUE
           END
       AND (q.text = ''
            OR strpos(_plain(concat_ws(' ', o.order_number, o.customer_name, o.customer_email, o.tracking_number)), q.text) > 0
            OR (length(q.digits) >= 4 AND strpos(regexp_replace(COALESCE(o.customer_phone, ''), '\D', '', 'g'), q.digits) > 0))
  ), page AS (
    SELECT f.*, CASE WHEN p_filter = 'to_ship' THEN EXTRACT(EPOCH FROM paid_at) ELSE -EXTRACT(EPOCH FROM COALESCE(paid_at, created_at)) END AS pos
      FROM f ORDER BY pos, id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'orders', COALESCE((
      SELECT jsonb_agg(
        to_jsonb(p) - 'access_token_hash' - 'idempotency_key' - 'stripe_checkout_url' - 'pos'
        || jsonb_build_object(
          'items', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id) FROM order_items i WHERE i.order_id = p.id), '[]'::JSONB),
          'open_return', (SELECT r.kind FROM return_requests r WHERE r.order_id = p.id AND r.status IN ('requested','label_sent','received') ORDER BY r.created_at DESC LIMIT 1))
        ORDER BY p.pos, p.id
      ) FROM page p
    ), '[]'::JSONB)
  );
$$ LANGUAGE sql STABLE;

-- Preparación en tres pasos: comprobar → embalar → etiqueta (esta última la da
-- admin_update_order_fulfillment con 'shipped' o 'ready_for_pickup').
CREATE OR REPLACE FUNCTION admin_prepare_order(p_order_id UUID, p_step TEXT, p_package TEXT DEFAULT NULL) RETURNS BOOLEAN AS $$
BEGIN
  IF p_step NOT IN ('checked','packed') THEN RAISE EXCEPTION 'invalid_step'; END IF;
  UPDATE orders SET
    fulfillment_status = CASE WHEN fulfillment_status = 'unfulfilled' THEN 'preparing' ELSE fulfillment_status END,
    checked_at   = COALESCE(checked_at, NOW()),
    packed_at    = CASE WHEN p_step = 'packed' THEN COALESCE(packed_at, NOW()) ELSE packed_at END,
    package_type = CASE WHEN p_step = 'packed' THEN COALESCE(p_package, package_type) ELSE package_type END
  WHERE id = p_order_id AND status = 'paid' AND fulfillment_status IN ('unfulfilled','preparing');
  IF NOT FOUND THEN RETURN FALSE; END IF;
  INSERT INTO order_events (order_id, type, data) VALUES (p_order_id, 'prepared_' || p_step, jsonb_strip_nulls(jsonb_build_object('package', p_package)));
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_set_order_note(p_order_id UUID, p_note TEXT) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE orders SET internal_note = NULLIF(btrim(p_note), '') WHERE id = p_order_id;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_resolve_attention(p_order_id UUID) RETURNS BOOLEAN AS $$
DECLARE
  v_reason TEXT;
BEGIN
  SELECT attention_reason INTO v_reason FROM orders WHERE id = p_order_id AND requires_attention FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  UPDATE orders SET requires_attention = FALSE, attention_reason = NULL WHERE id = p_order_id;
  INSERT INTO order_events (order_id, type, data) VALUES (p_order_id, 'attention_resolved', jsonb_build_object('reason', v_reason));
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- Marca un pedido para revisión (p. ej. la conciliación diaria con Stripe).
CREATE OR REPLACE FUNCTION flag_order(p_order_id UUID, p_reason TEXT) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE orders SET requires_attention = TRUE,
    attention_reason = CASE WHEN strpos(COALESCE(attention_reason, ''), p_reason) > 0 THEN attention_reason ELSE concat_ws('; ', attention_reason, p_reason) END
  WHERE id = p_order_id;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_dashboard(p_hold_days INTEGER DEFAULT 10) RETURNS JSONB AS $$
  WITH d AS (SELECT (date_trunc('day', NOW() AT TIME ZONE 'Europe/Madrid') AT TIME ZONE 'Europe/Madrid') AS today),
  paid AS (SELECT o.total - o.amount_refunded AS net, o.paid_at FROM orders o WHERE o.paid_at > NOW() - INTERVAL '31 days')
  SELECT jsonb_build_object(
    'to_prepare',     (SELECT count(*) FROM orders WHERE status = 'paid' AND fulfillment_status IN ('unfulfilled','preparing')),
    'in_transit',     (SELECT count(*) FROM orders WHERE status IN ('paid','completed') AND fulfillment_status = 'shipped'),
    'shipped_today',  (SELECT count(*) FROM orders, d WHERE delivery_method = 'shipping' AND shipped_at >= d.today),
    'ready_pickup',   (SELECT count(*) FROM orders WHERE status = 'paid' AND fulfillment_status = 'ready_for_pickup'),
    'pickup_overdue', (SELECT count(*) FROM orders WHERE status = 'paid' AND fulfillment_status = 'ready_for_pickup' AND shipped_at < NOW() - make_interval(days => p_hold_days)),
    'attention',      (SELECT count(*) FROM orders WHERE requires_attention),
    'pending_payment',(SELECT count(*) FROM orders WHERE status = 'pending'),
    'returns_open',   (SELECT count(*) FROM return_requests WHERE status IN ('requested','label_sent','received')),
    'withdrawals_open',(SELECT count(*) FROM return_requests WHERE kind = 'withdrawal' AND status IN ('requested','label_sent','received')),
    'reviews_pending',(SELECT count(*) FROM product_reviews WHERE status = 'pending'),
    'products_live',  (SELECT count(*) FROM equipment_products WHERE active),
    'products_draft', (SELECT count(*) FROM equipment_products WHERE NOT active),
    'low_stock',      (SELECT count(*) FROM equipment_products p WHERE p.active AND CASE
                         WHEN EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id)
                         THEN EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id AND v.stock <= v.low_stock_threshold)
                         ELSE p.stock <= p.low_stock_threshold END),
    'alerts_waiting', (SELECT count(*) FROM stock_alerts WHERE notified_at IS NULL),
    'sales_today',    (SELECT jsonb_build_object('orders', count(*), 'total', COALESCE(SUM(net), 0)) FROM paid, d WHERE paid_at >= d.today),
    'sales_7d',       (SELECT jsonb_build_object('orders', count(*), 'total', COALESCE(SUM(net), 0)) FROM paid WHERE paid_at > NOW() - INTERVAL '7 days'),
    'sales_30d',      (SELECT jsonb_build_object('orders', count(*), 'total', COALESCE(SUM(net), 0)) FROM paid WHERE paid_at > NOW() - INTERVAL '30 days')
  );
$$ LANGUAGE sql STABLE;

-- Pedidos a los que toca pedir la opinión: recibidos hace p_days días, sin
-- devolución abierta. Si nadie marcó la entrega, se cuentan 4 días de viaje.
CREATE OR REPLACE FUNCTION orders_due_review(p_days INTEGER DEFAULT 7, p_limit INTEGER DEFAULT 40) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(x.id), '[]'::JSONB) FROM (
    SELECT o.id FROM orders o
     WHERE o.status IN ('paid','completed') AND o.payment_status IN ('paid','partially_refunded')
       AND COALESCE(o.delivered_at, CASE WHEN o.fulfillment_status = 'shipped' THEN o.shipped_at + INTERVAL '4 days' END)
           BETWEEN NOW() - INTERVAL '45 days' AND NOW() - make_interval(days => p_days)
       AND NOT EXISTS (SELECT 1 FROM order_notices n WHERE n.order_id = o.id AND n.kind = 'review')
       -- Con un cambio a medias se espera; ya cerrado se pide igual, acabase bien o mal
       AND NOT EXISTS (SELECT 1 FROM return_requests r WHERE r.order_id = o.id AND r.status IN ('requested','label_sent','received'))
       AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_id IS NOT NULL)
     ORDER BY o.delivered_at NULLS LAST LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100)
  ) x;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION orders_overdue_pickup(p_hold_days INTEGER DEFAULT 10) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'order_number', order_number, 'customer_name', customer_name, 'customer_phone', customer_phone, 'since', shipped_at) ORDER BY shipped_at), '[]'::JSONB)
    FROM orders WHERE status = 'paid' AND fulfillment_status = 'ready_for_pickup' AND shipped_at < NOW() - make_interval(days => p_hold_days);
$$ LANGUAGE sql STABLE;

-- ---------- Seguridad ----------
ALTER TABLE order_notices    ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_reviews  ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_requests  ENABLE ROW LEVEL SECURITY;
ALTER TABLE return_items     ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices         ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON order_notices, product_reviews, return_requests, return_items, invoice_counters, invoices FROM anon, authenticated;
REVOKE ALL ON SEQUENCE return_number_seq FROM anon, authenticated;
GRANT USAGE ON SEQUENCE return_number_seq TO service_role;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_create_checkout_order_base(jsonb, jsonb)', 'create_checkout_order(jsonb, jsonb)', '_plain(text)', 'find_customer_order(text, text)',
    'update_order_address(uuid, jsonb, text, boolean)', 'get_order_events(uuid)', 'claim_order_notice(uuid, text)', 'release_order_notice(uuid, text)',
    'product_reviews_recalc()', 'submit_review(jsonb)', 'get_product_reviews(uuid, integer)', 'list_reviewed_items(uuid)',
    'admin_list_reviews(text, integer, integer)', 'admin_moderate_review(uuid, text, text, text)', 'next_return_number()',
    '_reserved_units(uuid, uuid)', '_returnable_units(uuid)', '_return_json(return_requests)', 'create_return_request(jsonb)',
    'create_withdrawal(jsonb)', 'mark_withdrawal_receipt(uuid)', 'withdrawals_without_receipt()', 'get_return_request(uuid)', 'list_order_returns(uuid)',
    'admin_list_returns(text, text, integer, integer)', 'admin_update_return(uuid, text, jsonb)', 'invoices_immutable()', '_next_invoice(text)',
    'issue_invoice(jsonb)', 'issue_rectifying_invoice(uuid, text, numeric, text)', 'get_order_invoices(uuid)', 'orders_without_invoice(integer)',
    'admin_list_invoices(date, date, integer, integer)', 'admin_list_orders(text, integer, integer, text)', 'admin_prepare_order(uuid, text, text)',
    'admin_set_order_note(uuid, text)', 'admin_resolve_attention(uuid)', 'flag_order(uuid, text)', 'admin_dashboard(integer)',
    'orders_due_review(integer, integer)', 'orders_overdue_pickup(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
