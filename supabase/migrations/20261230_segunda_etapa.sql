-- ============================================================
-- Segunda etapa 2027: motos en la tienda, reservas con señal, montaje,
-- carritos guardados, aviso de revisión, bajas y borrado de datos.
-- Ejecutar DESPUÉS de 20261229_posventa_2027.sql. Idempotente.
--
-- Seguridad: igual que en pedidos. RLS sin políticas y funciones solo para
-- service_role: el navegador nunca habla directamente con estas tablas.
-- ============================================================

-- ---------- 1. Motos ----------
-- El catálogo es el de los fabricantes (src/resources). Aquí va lo que solo
-- sabe la tienda: cuántas hay para ver en Ávila y, si se quiere, su precio.
CREATE TABLE IF NOT EXISTS motorcycle_listings (
  slug        TEXT          PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]{1,120}$'),
  in_store    INTEGER       NOT NULL DEFAULT 0 CHECK (in_store BETWEEN 0 AND 50),
  price       NUMERIC(10,2) CHECK (price IS NULL OR price > 0),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE SEQUENCE IF NOT EXISTS reservation_number_seq;
CREATE TABLE IF NOT EXISTS motorcycle_reservations (
  id                          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  number                      TEXT          NOT NULL UNIQUE DEFAULT ('RM-' || lpad(nextval('reservation_number_seq')::TEXT, 5, '0')),
  slug                        TEXT          NOT NULL,
  motorcycle                  TEXT          NOT NULL CHECK (length(motorcycle) <= 160),
  -- Precio que veía el cliente al reservar
  price                       NUMERIC(10,2),
  deposit                     NUMERIC(10,2) NOT NULL CHECK (deposit > 0),
  hold_days                   INTEGER       NOT NULL CHECK (hold_days BETWEEN 1 AND 90),
  hold_until                  DATE,
  customer_name               TEXT          NOT NULL CHECK (length(customer_name) BETWEEN 2 AND 120),
  customer_email              TEXT          NOT NULL CHECK (length(customer_email) <= 254),
  customer_phone              TEXT          NOT NULL CHECK (length(customer_phone) <= 30),
  status                      TEXT          NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','completed','cancelled','refunded')),
  -- Algo que la tienda tiene que mirar (cobro sin unidad libre, importe distinto…)
  attention                   TEXT,
  terms_version               TEXT,
  stripe_checkout_session_id  TEXT          UNIQUE,
  stripe_payment_intent_id    TEXT          UNIQUE,
  emailed_at                  TIMESTAMPTZ,
  paid_at                     TIMESTAMPTZ,
  closed_at                   TIMESTAMPTZ,
  created_at                  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS motorcycle_reservations_slug_idx ON motorcycle_reservations (slug, status);

-- Unidades apartadas: pagadas o a medio pagar (la sesión de Stripe dura 31 minutos).
CREATE OR REPLACE FUNCTION _reserved_motorcycles(p_slug TEXT, p_except UUID DEFAULT NULL) RETURNS INTEGER AS $$
  SELECT COUNT(*)::INTEGER FROM motorcycle_reservations
   WHERE slug = p_slug AND id IS DISTINCT FROM p_except
     AND (status = 'paid' OR (status = 'pending' AND created_at > NOW() - INTERVAL '45 minutes'));
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION list_motorcycle_listings() RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('slug', slug, 'in_store', in_store, 'free', GREATEST(in_store - _reserved_motorcycles(slug), 0), 'price', price)), '[]'::JSONB)
    FROM motorcycle_listings;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_save_motorcycle(p_slug TEXT, p_in_store INTEGER, p_price NUMERIC DEFAULT NULL) RETURNS VOID AS $$
  INSERT INTO motorcycle_listings (slug, in_store, price) VALUES (p_slug, p_in_store, p_price)
  ON CONFLICT (slug) DO UPDATE SET in_store = EXCLUDED.in_store, price = EXCLUDED.price, updated_at = NOW();
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION create_motorcycle_reservation(p JSONB) RETURNS JSONB AS $$
DECLARE
  l motorcycle_listings%ROWTYPE;
  r motorcycle_reservations%ROWTYPE;
BEGIN
  -- El bloqueo de la fila evita que dos personas aparten la misma unidad
  SELECT * INTO l FROM motorcycle_listings WHERE slug = p->>'slug' FOR UPDATE;
  IF NOT FOUND OR l.in_store <= _reserved_motorcycles(l.slug) THEN
    RAISE EXCEPTION 'moto_not_available';
  END IF;
  INSERT INTO motorcycle_reservations (slug, motorcycle, price, deposit, hold_days, customer_name, customer_email, customer_phone, terms_version)
  VALUES (l.slug, p->>'motorcycle', NULLIF(p->>'price', '')::NUMERIC, (p->>'deposit')::NUMERIC, (p->>'hold_days')::INTEGER,
          p->>'customer_name', p->>'customer_email', p->>'customer_phone', NULLIF(p->>'terms_version', ''))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION get_motorcycle_reservation(p_id UUID) RETURNS JSONB AS $$
  SELECT to_jsonb(r) FROM motorcycle_reservations r WHERE id = p_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION attach_reservation_session(p_id UUID, p_session_id TEXT) RETURNS VOID AS $$
  UPDATE motorcycle_reservations SET stripe_checkout_session_id = p_session_id WHERE id = p_id AND status = 'pending';
$$ LANGUAGE sql VOLATILE;

-- Cobro confirmado por Stripe. Repetirlo no cambia nada.
CREATE OR REPLACE FUNCTION confirm_motorcycle_reservation(p_id UUID, p_payment_intent_id TEXT, p_amount_cents BIGINT, p_currency TEXT) RETURNS JSONB AS $$
DECLARE
  r motorcycle_reservations%ROWTYPE;
  v_store INTEGER;
  v_notes TEXT[] := '{}';
BEGIN
  SELECT * INTO r FROM motorcycle_reservations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;
  IF r.status NOT IN ('pending','cancelled') THEN RETURN to_jsonb(r); END IF;

  IF p_amount_cents IS DISTINCT FROM round(r.deposit * 100)::BIGINT OR lower(COALESCE(p_currency, '')) <> 'eur' THEN
    v_notes := v_notes || 'El importe cobrado no es el de la señal'::TEXT;
  END IF;
  SELECT in_store INTO v_store FROM motorcycle_listings WHERE slug = r.slug FOR UPDATE;
  IF COALESCE(v_store, 0) <= _reserved_motorcycles(r.slug, r.id) THEN
    v_notes := v_notes || 'Señal cobrada sin ninguna unidad libre: llama al cliente'::TEXT;
  END IF;

  UPDATE motorcycle_reservations SET
    status = 'paid', paid_at = NOW(), closed_at = NULL, stripe_payment_intent_id = p_payment_intent_id,
    hold_until = (NOW() AT TIME ZONE 'Europe/Madrid')::DATE + hold_days,
    attention = NULLIF(array_to_string(v_notes, '. '), '')
  WHERE id = r.id RETURNING * INTO r;
  RETURN to_jsonb(r);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cancel_motorcycle_reservation(p_id UUID) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE motorcycle_reservations SET status = 'cancelled', closed_at = NOW() WHERE id = p_id AND status = 'pending';
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

-- Devolución total: la unidad queda libre. Una parcial se anota para mirarla.
CREATE OR REPLACE FUNCTION refund_motorcycle_reservation(p_payment_intent_id TEXT, p_refunded_cents BIGINT) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE motorcycle_reservations SET
    status    = CASE WHEN p_refunded_cents >= round(deposit * 100) THEN 'refunded' ELSE status END,
    closed_at = CASE WHEN p_refunded_cents >= round(deposit * 100) THEN COALESCE(closed_at, NOW()) ELSE closed_at END,
    attention = CASE WHEN p_refunded_cents >= round(deposit * 100) THEN NULL ELSE 'Se ha devuelto solo una parte de la señal' END
  WHERE stripe_payment_intent_id = p_payment_intent_id AND status <> 'refunded';
  RETURN EXISTS (SELECT 1 FROM motorcycle_reservations WHERE stripe_payment_intent_id = p_payment_intent_id);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION claim_reservation_email(p_id UUID) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE motorcycle_reservations SET emailed_at = NOW() WHERE id = p_id AND emailed_at IS NULL AND status = 'paid';
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION release_reservation_email(p_id UUID) RETURNS VOID AS $$
  UPDATE motorcycle_reservations SET emailed_at = NULL WHERE id = p_id;
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION admin_list_reservations(p_limit INTEGER DEFAULT 100) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(x) - 'stripe_checkout_session_id'), '[]'::JSONB) FROM (
    SELECT * FROM motorcycle_reservations WHERE paid_at IS NOT NULL
     ORDER BY (status = 'paid') DESC, paid_at DESC LIMIT LEAST(GREATEST(p_limit, 1), 500)
  ) x;
$$ LANGUAGE sql STABLE;

-- Moto vendida: se cierra la reserva y se resta la unidad de la tienda.
CREATE OR REPLACE FUNCTION admin_complete_reservation(p_id UUID) RETURNS BOOLEAN AS $$
DECLARE
  v_slug TEXT;
BEGIN
  UPDATE motorcycle_reservations SET status = 'completed', closed_at = NOW(), attention = NULL
   WHERE id = p_id AND status = 'paid' RETURNING slug INTO v_slug;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  UPDATE motorcycle_listings SET in_store = GREATEST(in_store - 1, 0), updated_at = NOW() WHERE slug = v_slug;
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- ---------- 2. «Te lo montamos» ----------
-- Al pagarse un pedido con montaje, la cita entra en la agenda del taller sin
-- confirmar. Solo una vez por pedido: su id queda apuntado en el propio pedido.
CREATE OR REPLACE FUNCTION book_order_fitting(p_order_id UUID) RETURNS BOOLEAN AS $$
DECLARE
  o orders%ROWTYPE;
  v_id UUID;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.fitting IS NULL OR o.payment_status <> 'paid' OR o.fitting ? 'appointment_id' THEN
    RETURN FALSE;
  END IF;
  INSERT INTO citas (nombre, email, telefono, fecha, hora, vehiculo, motivo, resumen)
  VALUES (o.customer_name, o.customer_email, o.customer_phone, (o.fitting->>'day')::DATE, o.fitting->>'hour', o.fitting->>'vehicle', 'otro',
          left('Montaje del pedido ' || o.order_number || ': ' || (SELECT string_agg(i.quantity || ' × ' || i.brand_snapshot || ' ' || i.product_name_snapshot, ', ') FROM order_items i WHERE i.order_id = o.id), 1000))
  RETURNING id INTO v_id;
  UPDATE orders SET fitting = o.fitting || jsonb_build_object('appointment_id', v_id) WHERE id = o.id;
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- ---------- 3. Carritos guardados ----------
CREATE TABLE IF NOT EXISTS saved_carts (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT        NOT NULL CHECK (length(email) <= 254),
  items        JSONB       NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  -- El cliente marcó que se lo recordemos (una vez)
  remind       BOOLEAN     NOT NULL DEFAULT FALSE,
  reminded_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS saved_carts_email_idx ON saved_carts (email);

-- Guardar otra vez no deja recordatorios viejos pendientes.
CREATE OR REPLACE FUNCTION save_cart(p_email TEXT, p_items JSONB, p_remind BOOLEAN) RETURNS UUID AS $$
DECLARE
  v_id UUID;
BEGIN
  UPDATE saved_carts SET remind = FALSE WHERE email = p_email AND reminded_at IS NULL;
  INSERT INTO saved_carts (email, items, remind) VALUES (p_email, p_items, COALESCE(p_remind, FALSE)) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION get_saved_cart(p_id UUID) RETURNS JSONB AS $$
  SELECT items FROM saved_carts WHERE id = p_id;
$$ LANGUAGE sql STABLE;

-- Un recordatorio al día siguiente, y solo si no ha comprado mientras tanto.
CREATE OR REPLACE FUNCTION claim_cart_reminders(p_limit INTEGER DEFAULT 30) RETURNS JSONB AS $$
  WITH due AS (
    SELECT c.id FROM saved_carts c
     WHERE c.remind AND c.reminded_at IS NULL AND c.created_at BETWEEN NOW() - INTERVAL '7 days' AND NOW() - INTERVAL '18 hours'
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE lower(o.customer_email) = c.email AND o.paid_at > c.created_at)
     ORDER BY c.created_at LIMIT LEAST(GREATEST(p_limit, 1), 100) FOR UPDATE SKIP LOCKED
  ), sent AS (
    UPDATE saved_carts c SET reminded_at = NOW() FROM due WHERE c.id = due.id RETURNING c.id, c.email, c.items
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(sent)), '[]'::JSONB) FROM sent;
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION release_cart_reminder(p_id UUID) RETURNS VOID AS $$
  UPDATE saved_carts SET reminded_at = NULL WHERE id = p_id;
$$ LANGUAGE sql VOLATILE;

-- ---------- 4. Aviso de la próxima revisión ----------
ALTER TABLE citas
  -- El cliente lo pidió al reservar la cita
  ADD COLUMN IF NOT EXISTS avisar_revision BOOLEAN NOT NULL DEFAULT FALSE,
  -- Lo pone el taller al marcarla como hecha
  ADD COLUMN IF NOT EXISTS avisar_el       DATE,
  ADD COLUMN IF NOT EXISTS avisada_at      TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION claim_service_reminders(p_limit INTEGER DEFAULT 30) RETURNS JSONB AS $$
  WITH due AS (
    SELECT id FROM citas
     WHERE avisar_revision AND avisada_at IS NULL AND avisar_el <= (NOW() AT TIME ZONE 'Europe/Madrid')::DATE
     ORDER BY avisar_el LIMIT LEAST(GREATEST(p_limit, 1), 100) FOR UPDATE SKIP LOCKED
  ), sent AS (
    UPDATE citas c SET avisada_at = NOW() FROM due WHERE c.id = due.id RETURNING c.id, c.email, c.nombre, c.vehiculo, c.fecha
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(sent)), '[]'::JSONB) FROM sent;
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION release_service_reminder(p_id UUID) RETURNS VOID AS $$
  UPDATE citas SET avisada_at = NULL WHERE id = p_id;
$$ LANGUAGE sql VOLATILE;

-- ---------- 5. Bajas y borrado ----------
-- Darse de baja corta toda la publicidad. Los avisos de un pedido o de una cita siguen llegando.
CREATE OR REPLACE FUNCTION unsubscribe(p_email TEXT) RETURNS VOID AS $$
  DELETE FROM subscribers WHERE lower(email) = lower(p_email);
  UPDATE citas SET avisar_revision = FALSE WHERE lower(email) = lower(p_email) AND avisar_revision;
  UPDATE saved_carts SET remind = FALSE WHERE email = lower(p_email) AND remind;
$$ LANGUAGE sql VOLATILE;

-- Plazos de /privacidad. Quien se apuntó antes de esta versión no se toca:
-- entonces no siempre se pedía confirmar el email.
CREATE OR REPLACE FUNCTION purge_personal_data() RETURNS VOID AS $$
  DELETE FROM citas WHERE fecha < CURRENT_DATE - INTERVAL '3 years';
  DELETE FROM subscribers WHERE NOT COALESCE(confirmado, FALSE) AND created_at >= DATE '2026-12-30' AND created_at < NOW() - INTERVAL '30 days';
  DELETE FROM saved_carts WHERE created_at < NOW() - INTERVAL '30 days';
  DELETE FROM motorcycle_reservations WHERE paid_at IS NULL AND created_at < NOW() - INTERVAL '30 days';
$$ LANGUAGE sql VOLATILE;

-- ---------- Seguridad ----------
ALTER TABLE motorcycle_listings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE motorcycle_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_carts             ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON motorcycle_listings, motorcycle_reservations, saved_carts FROM anon, authenticated;
REVOKE ALL ON SEQUENCE reservation_number_seq FROM anon, authenticated;
GRANT USAGE ON SEQUENCE reservation_number_seq TO service_role;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_reserved_motorcycles(text, uuid)', 'list_motorcycle_listings()', 'admin_save_motorcycle(text, integer, numeric)',
    'create_motorcycle_reservation(jsonb)', 'get_motorcycle_reservation(uuid)', 'attach_reservation_session(uuid, text)',
    'confirm_motorcycle_reservation(uuid, text, bigint, text)', 'cancel_motorcycle_reservation(uuid)', 'refund_motorcycle_reservation(text, bigint)',
    'claim_reservation_email(uuid)', 'release_reservation_email(uuid)', 'admin_list_reservations(integer)', 'admin_complete_reservation(uuid)',
    'book_order_fitting(uuid)', 'save_cart(text, jsonb, boolean)', 'get_saved_cart(uuid)', 'claim_cart_reminders(integer)', 'release_cart_reminder(uuid)',
    'claim_service_reminders(integer)', 'release_service_reminder(uuid)', 'unsubscribe(text)', 'purge_personal_data()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
