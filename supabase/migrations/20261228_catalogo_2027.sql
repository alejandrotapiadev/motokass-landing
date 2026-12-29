-- ============================================================
-- Catálogo 2027: productos y stock desde el panel
-- Ejecutar DESPUÉS de 20260928_equipment.sql, 20260929_orders.sql y
-- 20261210_venta_online.sql. Idempotente: se puede ejecutar dos veces.
--
--   1. Datos de seguridad, uso, tallaje y orden de cada producto.
--   2. Datos internos (coste, proveedor, estantería) en tabla aparte:
--      los productos activos son de lectura pública y el coste no.
--   3. Guías de tallas por marca.
--   4. Historial de precios: el «precio anterior» solo puede ser el más
--      bajo de los 30 días previos a la rebaja (LOCM, art. 20).
--   5. Avisos de «ya vuelve a haber tu talla» y búsquedas sin resultado.
--   6. Movimientos de stock y funciones del panel.
--   7. Carpeta de fotos en Storage y borradores del blog.
-- ============================================================

-- ---------- 1. Producto ----------
CREATE TABLE IF NOT EXISTS size_guides (
  id          UUID          DEFAULT gen_random_uuid() PRIMARY KEY,
  name        TEXT          NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  brand       TEXT          NOT NULL CHECK (length(brand) BETWEEN 1 AND 60),
  measure     TEXT          NOT NULL CHECK (measure IN ('cabeza','mano','pie','cintura','pecho')),
  audience    TEXT          NOT NULL DEFAULT 'adulto' CHECK (audience IN ('adulto','mujer','infantil')),
  -- [{ "size": "M", "min": 57, "max": 58, "extra": "EU 41" }] · medidas en cm
  sizes       JSONB         NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(sizes) = 'array'),
  -- De dónde sale la tabla (web o catálogo oficial de la marca)
  source      TEXT          CHECK (source IS NULL OR length(source) <= 300),
  notes       TEXT          CHECK (notes IS NULL OR length(notes) <= 500),
  active      BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

ALTER TABLE equipment_products
  ADD COLUMN IF NOT EXISTS uses                 TEXT[]      NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS model                TEXT,
  ADD COLUMN IF NOT EXISTS homologation         TEXT,
  ADD COLUMN IF NOT EXISTS manufacturer_name    TEXT,
  ADD COLUMN IF NOT EXISTS manufacturer_address TEXT,
  ADD COLUMN IF NOT EXISTS manufacturer_contact TEXT,
  ADD COLUMN IF NOT EXISTS eu_responsible       TEXT,
  ADD COLUMN IF NOT EXISTS safety_warnings      TEXT,
  ADD COLUMN IF NOT EXISTS manual_url           TEXT        CHECK (manual_url IS NULL OR manual_url ~ '^https://'),
  ADD COLUMN IF NOT EXISTS conformity_url       TEXT        CHECK (conformity_url IS NULL OR conformity_url ~ '^https://'),
  ADD COLUMN IF NOT EXISTS size_guide_id        UUID        REFERENCES size_guides(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS complement_ids       UUID[]      NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS compatible_models    TEXT[]      NOT NULL DEFAULT '{}',
  -- Años de esos modelos a los que les vale (vacío = todos)
  ADD COLUMN IF NOT EXISTS compatible_from      INTEGER     CHECK (compatible_from BETWEEN 1980 AND 2100),
  ADD COLUMN IF NOT EXISTS compatible_to        INTEGER     CHECK (compatible_to BETWEEN 1980 AND 2100),
  ADD COLUMN IF NOT EXISTS manual_rank          INTEGER     CHECK (manual_rank IS NULL OR manual_rank > 0),
  ADD COLUMN IF NOT EXISTS units_sold           INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS supplier_lead_days   INTEGER     CHECK (supplier_lead_days IS NULL OR supplier_lead_days BETWEEN 1 AND 90),
  ADD COLUMN IF NOT EXISTS fit_small            INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fit_exact            INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fit_large            INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS low_stock_threshold  INTEGER     NOT NULL DEFAULT 1 CHECK (low_stock_threshold >= 0),
  -- Momento en que empezó la rebaja actual (lo pone el trigger)
  ADD COLUMN IF NOT EXISTS offer_since          TIMESTAMPTZ;

ALTER TABLE equipment_variants
  ADD COLUMN IF NOT EXISTS low_stock_threshold  INTEGER     NOT NULL DEFAULT 1 CHECK (low_stock_threshold >= 0);

CREATE INDEX IF NOT EXISTS equipment_products_uses_idx ON equipment_products USING GIN (uses);
CREATE INDEX IF NOT EXISTS equipment_variants_ean_idx  ON equipment_variants (ean) WHERE ean IS NOT NULL;

-- ---------- 2. Datos internos ----------
CREATE TABLE IF NOT EXISTS equipment_private (
  product_id    UUID          PRIMARY KEY REFERENCES equipment_products(id) ON DELETE CASCADE,
  cost          NUMERIC(10,2) CHECK (cost IS NULL OR cost >= 0),   -- lo que cuesta, sin IVA
  supplier      TEXT          CHECK (supplier IS NULL OR length(supplier) <= 120),
  supplier_ref  TEXT          CHECK (supplier_ref IS NULL OR length(supplier_ref) <= 80),
  shelf         TEXT          CHECK (shelf IS NULL OR length(shelf) <= 40),  -- «Estantería A-3»
  notes         TEXT          CHECK (notes IS NULL OR length(notes) <= 1000),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- ---------- 4. Historial de precios ----------
CREATE TABLE IF NOT EXISTS equipment_price_history (
  id          BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  UUID          NOT NULL REFERENCES equipment_products(id) ON DELETE CASCADE,
  price       NUMERIC(10,2) NOT NULL,
  valid_from  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  valid_to    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS equipment_price_history_idx ON equipment_price_history (product_id, valid_from DESC);

-- Solo cuenta el precio al que se ha podido comprar: con el producto publicado.
CREATE OR REPLACE FUNCTION equipment_price_track() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.active AND (NOT NEW.active OR NEW.price <> OLD.price) THEN
      UPDATE equipment_price_history SET valid_to = NOW() WHERE product_id = NEW.id AND valid_to IS NULL;
    END IF;
    IF NOT NEW.active OR (OLD.active AND NEW.price = OLD.price) THEN
      RETURN NULL;
    END IF;
  ELSIF NOT NEW.active THEN
    RETURN NULL;
  END IF;
  INSERT INTO equipment_price_history (product_id, price) VALUES (NEW.id, NEW.price);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS equipment_price_track ON equipment_products;
CREATE TRIGGER equipment_price_track
  AFTER INSERT OR UPDATE OF price, active ON equipment_products
  FOR EACH ROW EXECUTE FUNCTION equipment_price_track();

CREATE OR REPLACE FUNCTION equipment_offer_since() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.compare_at_price IS NULL THEN
    NEW.offer_since := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.offer_since := NOW();
  ELSIF OLD.compare_at_price IS NULL OR OLD.offer_since IS NULL THEN
    NEW.offer_since := NOW();
  ELSE
    NEW.offer_since := OLD.offer_since;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS equipment_offer_since ON equipment_products;
CREATE TRIGGER equipment_offer_since
  BEFORE INSERT OR UPDATE ON equipment_products
  FOR EACH ROW EXECUTE FUNCTION equipment_offer_since();

-- Punto de partida para lo que ya estuviera publicado
INSERT INTO equipment_price_history (product_id, price, valid_from)
SELECT p.id, p.price, p.updated_at FROM equipment_products p
 WHERE p.active AND NOT EXISTS (SELECT 1 FROM equipment_price_history h WHERE h.product_id = p.id);

-- Precio más bajo aplicado en los 30 días anteriores a p_at. NULL si no estuvo
-- a la venta en la web. Se ignoran los precios que duraron menos de 10 minutos
-- (un error al teclear corregido enseguida).
CREATE OR REPLACE FUNCTION reference_price(p_product_id UUID, p_at TIMESTAMPTZ DEFAULT NOW()) RETURNS NUMERIC AS $$
  SELECT MIN(h.price) FROM equipment_price_history h
   WHERE h.product_id = p_product_id
     AND h.valid_from < p_at
     AND COALESCE(h.valid_to, p_at) > p_at - INTERVAL '30 days'
     AND LEAST(COALESCE(h.valid_to, p_at), p_at) - h.valid_from >= INTERVAL '10 minutes';
$$ LANGUAGE sql STABLE;

-- ---------- 5. Avisos de talla y búsquedas ----------
CREATE TABLE IF NOT EXISTS stock_alerts (
  id           UUID         DEFAULT gen_random_uuid() PRIMARY KEY,
  product_id   UUID         NOT NULL REFERENCES equipment_products(id) ON DELETE CASCADE,
  variant_id   UUID         REFERENCES equipment_variants(id) ON DELETE CASCADE,
  email        TEXT         NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  notified_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_alerts_once_idx
  ON stock_alerts (product_id, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID), lower(email))
  WHERE notified_at IS NULL;
CREATE INDEX IF NOT EXISTS stock_alerts_pending_idx ON stock_alerts (created_at) WHERE notified_at IS NULL;

CREATE TABLE IF NOT EXISTS search_misses (
  term      TEXT         PRIMARY KEY CHECK (length(term) BETWEEN 2 AND 60),
  hits      INTEGER      NOT NULL DEFAULT 1,
  first_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  last_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ---------- 6. Movimientos de stock ----------
CREATE TABLE IF NOT EXISTS stock_movements (
  id           BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id   UUID         NOT NULL REFERENCES equipment_products(id) ON DELETE CASCADE,
  variant_id   UUID         REFERENCES equipment_variants(id) ON DELETE SET NULL,
  size         TEXT,
  delta        INTEGER      NOT NULL CHECK (delta <> 0),
  stock_after  INTEGER      NOT NULL,
  reason       TEXT         NOT NULL CHECK (reason IN ('alta','ajuste','recuento','venta_tienda','entrada','merma','devolucion','cambio')),
  note         TEXT         CHECK (note IS NULL OR length(note) <= 200),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS stock_movements_idx ON stock_movements (created_at DESC);

-- ---------- Seguridad ----------
ALTER TABLE size_guides             ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipment_private       ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipment_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_alerts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_misses           ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements         ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON size_guides, equipment_private, equipment_price_history, stock_alerts, search_misses, stock_movements
  FROM anon, authenticated;

DROP TRIGGER IF EXISTS size_guides_updated_at ON size_guides;
CREATE TRIGGER size_guides_updated_at BEFORE UPDATE ON size_guides
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Funciones (solo service_role)
-- ============================================================

CREATE OR REPLACE FUNCTION _text_array(j JSONB) RETURNS TEXT[] AS $$
  SELECT COALESCE(array_agg(btrim(x.v) ORDER BY x.n) FILTER (WHERE btrim(x.v) <> ''), '{}')
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(j) = 'array' THEN j ELSE '[]'::JSONB END) WITH ORDINALITY AS x(v, n);
$$ LANGUAGE sql IMMUTABLE;

-- Unidades vendidas en la web que siguen en la tienda, o apartadas en un pago abierto.
CREATE OR REPLACE FUNCTION _reserved_units(p_product_id UUID, p_variant_id UUID) RETURNS INTEGER AS $$
  SELECT COALESCE(SUM(i.quantity), 0)::INTEGER
    FROM order_items i JOIN orders o ON o.id = i.order_id
   WHERE i.product_id = p_product_id
     AND i.variant_id IS NOT DISTINCT FROM p_variant_id
     AND o.stock_reserved
     AND (o.status = 'pending' OR (o.status = 'paid' AND o.fulfillment_status IN ('unfulfilled','preparing','ready_for_pickup')));
$$ LANGUAGE sql STABLE;

-- Producto completo para el panel: tallas con unidades apartadas y datos internos.
CREATE OR REPLACE FUNCTION _admin_product(p equipment_products) RETURNS JSONB AS $$
  SELECT to_jsonb(p) || jsonb_build_object(
    'reserved', _reserved_units(p.id, NULL),
    'reference_price', reference_price(p.id, COALESCE(p.offer_since, NOW())),
    'was_published', p.active OR EXISTS (SELECT 1 FROM equipment_price_history h WHERE h.product_id = p.id),
    'variants', COALESCE((
      SELECT jsonb_agg(to_jsonb(v) || jsonb_build_object('reserved', _reserved_units(p.id, v.id)) ORDER BY v.color NULLS FIRST, v.size)
        FROM equipment_variants v WHERE v.product_id = p.id), '[]'::JSONB),
    'private', (SELECT to_jsonb(x) - 'product_id' - 'updated_at' FROM equipment_private x WHERE x.product_id = p.id),
    'alerts', (SELECT count(*) FROM stock_alerts a WHERE a.product_id = p.id AND a.notified_at IS NULL)
  );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_get_product(p_id UUID) RETURNS JSONB AS $$
  SELECT _admin_product(p) FROM equipment_products p WHERE p.id = p_id;
$$ LANGUAGE sql STABLE;

--   p_filter: 'all' | 'published' | 'draft' | 'low' (alguna talla con pocas unidades) | 'out' (agotado)
CREATE OR REPLACE FUNCTION admin_list_products(
  p_filter TEXT DEFAULT 'all', p_query TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 50, p_offset INTEGER DEFAULT 0
) RETURNS JSONB AS $$
  WITH q AS (
    SELECT '%' || replace(replace(replace(btrim(COALESCE(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pat,
           btrim(COALESCE(p_query, '')) AS raw
  ), s AS (
    SELECT p.id,
           COALESCE((SELECT SUM(v.stock) FROM equipment_variants v WHERE v.product_id = p.id), p.stock) AS total,
           EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id) AS has_variants,
           EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id AND v.stock <= v.low_stock_threshold) AS low_variant
      FROM equipment_products p
  ), f AS (
    SELECT p.* FROM equipment_products p JOIN s USING (id), q
     WHERE CASE COALESCE(p_filter, 'all')
             WHEN 'published' THEN p.active
             WHEN 'draft'     THEN NOT p.active
             WHEN 'low'       THEN p.active AND CASE WHEN s.has_variants THEN s.low_variant ELSE p.stock <= p.low_stock_threshold END
             WHEN 'out'       THEN p.active AND s.total = 0
             ELSE TRUE
           END
       AND (q.raw = '' OR p.name ILIKE q.pat OR p.brand ILIKE q.pat OR p.model ILIKE q.pat OR p.sku ILIKE q.pat OR p.ean = q.raw
            OR EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id AND (v.sku ILIKE q.pat OR v.ean = q.raw)))
  ), page AS (
    SELECT * FROM f ORDER BY updated_at DESC, id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'products', COALESCE((SELECT jsonb_agg(_admin_product(page::equipment_products) ORDER BY updated_at DESC, id) FROM page), '[]'::JSONB)
  );
$$ LANGUAGE sql STABLE;

/*
 * Crea o actualiza un producto con sus tallas en una sola transacción.
 *
 * El stock se guarda como diferencia (stock - stock_before): si mientras se
 * editaba la ficha ha entrado una venta, no se pisa.
 *
 * Errores: not_found, slug_taken, sku_taken, invalid_price, compare_at_too_low,
 *          compare_at_too_high (DETAIL = precio máximo que se puede enseñar),
 *          prior_price_unconfirmed, variant_in_use, stock_negative
 */
CREATE OR REPLACE FUNCTION admin_save_product(p JSONB) RETURNS JSONB AS $$
DECLARE
  v_id       UUID := NULLIF(p->>'id', '')::UUID;
  v_old      equipment_products%ROWTYPE;
  v_price    NUMERIC(10,2) := (p->>'price')::NUMERIC;
  v_compare  NUMERIC(10,2) := NULLIF((p->>'compare_at_price')::NUMERIC, 0);
  v_ref      NUMERIC(10,2);
  v_slug     TEXT := btrim(p->>'slug');
  v_delta    INTEGER;
  v_stock    INTEGER;
  v_vid      UUID;
  v_keep     UUID[] := '{}';
  v_reason   TEXT := 'ajuste';
  v          JSONB;
  r          RECORD;
BEGIN
  IF v_price IS NULL OR v_price < 0 THEN RAISE EXCEPTION 'invalid_price'; END IF;

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_old FROM equipment_products WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM equipment_products WHERE slug = v_slug AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'slug_taken' USING DETAIL = v_slug;
  END IF;

  IF v_compare IS NOT NULL THEN
    IF v_compare <= v_price THEN RAISE EXCEPTION 'compare_at_too_low'; END IF;
    v_ref := CASE WHEN v_id IS NULL THEN NULL ELSE reference_price(v_id, COALESCE(v_old.offer_since, NOW())) END;
    IF v_ref IS NOT NULL AND v_compare > v_ref THEN
      RAISE EXCEPTION 'compare_at_too_high' USING DETAIL = v_ref::TEXT;
    END IF;
    IF v_ref IS NULL AND v_compare IS DISTINCT FROM v_old.compare_at_price AND NOT COALESCE((p->>'prior_confirmed')::BOOLEAN, FALSE) THEN
      RAISE EXCEPTION 'prior_price_unconfirmed';
    END IF;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO equipment_products (slug, brand, name, category, price, active)
    VALUES (v_slug, btrim(p->>'brand'), btrim(p->>'name'), p->>'category', v_price, FALSE)
    RETURNING id INTO v_id;
    v_reason := 'alta';
  END IF;

  UPDATE equipment_products SET
    slug = v_slug,
    brand = btrim(p->>'brand'),
    name = btrim(p->>'name'),
    category = p->>'category',
    price = v_price,
    compare_at_price = v_compare,
    sku = NULLIF(btrim(p->>'sku'), ''),
    ean = NULLIF(btrim(p->>'ean'), ''),
    model = NULLIF(btrim(p->>'model'), ''),
    type = NULLIF(btrim(p->>'type'), ''),
    description = COALESCE(btrim(p->>'description'), ''),
    images = _text_array(p->'images'),
    colors = COALESCE(NULLIF(p->'colors', 'null'::JSONB), '[]'::JSONB),
    sizes = _text_array(p->'sizes'),
    features = _text_array(p->'features'),
    materials = _text_array(p->'materials'),
    technology = _text_array(p->'technology'),
    gender = NULLIF(p->>'gender', ''),
    season = NULLIF(p->>'season', ''),
    tags = _text_array(p->'tags'),
    badges = _text_array(p->'badges'),
    uses = _text_array(p->'uses'),
    homologation = NULLIF(btrim(p->>'homologation'), ''),
    manufacturer_name = NULLIF(btrim(p->>'manufacturer_name'), ''),
    manufacturer_address = NULLIF(btrim(p->>'manufacturer_address'), ''),
    manufacturer_contact = NULLIF(btrim(p->>'manufacturer_contact'), ''),
    eu_responsible = NULLIF(btrim(p->>'eu_responsible'), ''),
    safety_warnings = NULLIF(btrim(p->>'safety_warnings'), ''),
    manual_url = NULLIF(btrim(p->>'manual_url'), ''),
    conformity_url = NULLIF(btrim(p->>'conformity_url'), ''),
    size_guide_id = NULLIF(p->>'size_guide_id', '')::UUID,
    complement_ids = _text_array(p->'complement_ids')::UUID[],
    compatible_models = _text_array(p->'compatible_models'),
    compatible_from = NULLIF(p->>'compatible_from', '')::INTEGER,
    compatible_to = NULLIF(p->>'compatible_to', '')::INTEGER,
    manual_rank = NULLIF(p->>'manual_rank', '')::INTEGER,
    supplier_lead_days = NULLIF(p->>'supplier_lead_days', '')::INTEGER,
    weight_grams = NULLIF(p->>'weight_grams', '')::INTEGER,
    package_length_cm = NULLIF(p->>'package_length_cm', '')::NUMERIC,
    package_width_cm = NULLIF(p->>'package_width_cm', '')::NUMERIC,
    package_height_cm = NULLIF(p->>'package_height_cm', '')::NUMERIC,
    low_stock_threshold = COALESCE(NULLIF(p->>'low_stock_threshold', '')::INTEGER, 1),
    featured = COALESCE((p->>'featured')::BOOLEAN, FALSE),
    active = COALESCE((p->>'active')::BOOLEAN, FALSE)
  WHERE id = v_id;

  -- Tallas que ya no están en la ficha
  FOR v IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'variants') = 'array' THEN p->'variants' ELSE '[]'::JSONB END) LOOP
    IF NULLIF(v->>'id', '') IS NOT NULL THEN v_keep := v_keep || (v->>'id')::UUID; END IF;
  END LOOP;
  FOR r IN SELECT id, size FROM equipment_variants WHERE product_id = v_id AND NOT (id = ANY(v_keep)) FOR UPDATE LOOP
    IF _reserved_units(v_id, r.id) > 0 THEN
      RAISE EXCEPTION 'variant_in_use' USING DETAIL = COALESCE(r.size, '');
    END IF;
    DELETE FROM equipment_variants WHERE id = r.id;
  END LOOP;

  FOR v IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'variants') = 'array' THEN p->'variants' ELSE '[]'::JSONB END) LOOP
    v_delta := COALESCE((v->>'stock')::INTEGER, 0) - COALESCE((v->>'stock_before')::INTEGER, 0);
    IF NULLIF(v->>'id', '') IS NOT NULL THEN
      UPDATE equipment_variants SET
        sku = btrim(v->>'sku'), ean = NULLIF(btrim(v->>'ean'), ''),
        color = NULLIF(btrim(v->>'color'), ''), size = NULLIF(btrim(v->>'size'), ''),
        price = NULLIF(v->>'price', '')::NUMERIC,
        low_stock_threshold = COALESCE(NULLIF(v->>'low_stock_threshold', '')::INTEGER, 1),
        stock = stock + v_delta
      WHERE id = (v->>'id')::UUID AND product_id = v_id AND stock + v_delta >= 0
      RETURNING id, stock INTO v_vid, v_stock;
      IF NOT FOUND THEN RAISE EXCEPTION 'stock_negative' USING DETAIL = COALESCE(v->>'size', ''); END IF;
    ELSE
      IF v_delta < 0 THEN RAISE EXCEPTION 'stock_negative' USING DETAIL = COALESCE(v->>'size', ''); END IF;
      INSERT INTO equipment_variants (product_id, sku, ean, color, size, price, low_stock_threshold, stock)
      VALUES (v_id, btrim(v->>'sku'), NULLIF(btrim(v->>'ean'), ''), NULLIF(btrim(v->>'color'), ''), NULLIF(btrim(v->>'size'), ''),
              NULLIF(v->>'price', '')::NUMERIC, COALESCE(NULLIF(v->>'low_stock_threshold', '')::INTEGER, 1), v_delta)
      RETURNING id, stock INTO v_vid, v_stock;
    END IF;
    IF v_delta <> 0 THEN
      INSERT INTO stock_movements (product_id, variant_id, size, delta, stock_after, reason)
      VALUES (v_id, v_vid, NULLIF(btrim(v->>'size'), ''), v_delta, v_stock, v_reason);
    END IF;
  END LOOP;

  -- Producto sin tallas: stock en la propia ficha
  v_delta := COALESCE((p->>'stock')::INTEGER, 0) - COALESCE((p->>'stock_before')::INTEGER, 0);
  IF v_delta <> 0 AND NOT EXISTS (SELECT 1 FROM equipment_variants WHERE product_id = v_id) THEN
    UPDATE equipment_products SET stock = stock + v_delta WHERE id = v_id AND stock + v_delta >= 0 RETURNING stock INTO v_stock;
    IF NOT FOUND THEN RAISE EXCEPTION 'stock_negative'; END IF;
    INSERT INTO stock_movements (product_id, delta, stock_after, reason) VALUES (v_id, v_delta, v_stock, v_reason);
  END IF;

  IF jsonb_typeof(p->'private') = 'object' THEN
    INSERT INTO equipment_private (product_id, cost, supplier, supplier_ref, shelf, notes)
    VALUES (v_id, NULLIF(p#>>'{private,cost}', '')::NUMERIC, NULLIF(btrim(p#>>'{private,supplier}'), ''),
            NULLIF(btrim(p#>>'{private,supplier_ref}'), ''), NULLIF(btrim(p#>>'{private,shelf}'), ''), NULLIF(btrim(p#>>'{private,notes}'), ''))
    ON CONFLICT (product_id) DO UPDATE SET cost = EXCLUDED.cost, supplier = EXCLUDED.supplier, supplier_ref = EXCLUDED.supplier_ref,
      shelf = EXCLUDED.shelf, notes = EXCLUDED.notes, updated_at = NOW();
  END IF;

  RETURN jsonb_build_object('id', v_id, 'slug', v_slug);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'sku_taken' USING DETAIL = SQLERRM;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_set_product_active(p_id UUID, p_active BOOLEAN) RETURNS BOOLEAN AS $$
BEGIN
  UPDATE equipment_products SET active = p_active WHERE id = p_id;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

-- Solo se borra lo que nunca se ha vendido; lo demás se oculta.
CREATE OR REPLACE FUNCTION admin_delete_product(p_id UUID) RETURNS BOOLEAN AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM order_items WHERE product_id = p_id) THEN
    RAISE EXCEPTION 'product_has_orders';
  END IF;
  DELETE FROM equipment_products WHERE id = p_id;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

-- Busca por código de barras o referencia. Los lectores pueden añadir o quitar
-- ceros por delante (UPC de 12 cifras leído como EAN de 13).
CREATE OR REPLACE FUNCTION admin_find_by_code(p_code TEXT) RETURNS JSONB AS $$
  WITH c AS (SELECT btrim(p_code) AS raw, CASE WHEN btrim(p_code) ~ '^\d+$' THEN ltrim(btrim(p_code), '0') END AS digits),
  hits AS (
    SELECT p.id AS product_id, v.id AS variant_id, p.name, p.brand, p.images[1] AS image, v.color, v.size, v.sku, v.ean, v.stock, p.active,
           _reserved_units(p.id, v.id) AS reserved
      FROM equipment_variants v JOIN equipment_products p ON p.id = v.product_id, c
     WHERE upper(v.sku) = upper(c.raw) OR (c.digits <> '' AND ltrim(v.ean, '0') = c.digits)
    UNION ALL
    SELECT p.id, NULL, p.name, p.brand, p.images[1], NULL, NULL, p.sku, p.ean, p.stock, p.active, _reserved_units(p.id, NULL)
      FROM equipment_products p, c
     WHERE NOT EXISTS (SELECT 1 FROM equipment_variants v WHERE v.product_id = p.id)
       AND (upper(p.sku) = upper(c.raw) OR (c.digits <> '' AND ltrim(p.ean, '0') = c.digits))
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(hits)), '[]'::JSONB) FROM hits;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_adjust_stock(
  p_product_id UUID, p_variant_id UUID, p_delta INTEGER, p_reason TEXT DEFAULT 'ajuste', p_note TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  v_stock INTEGER;
  v_size  TEXT;
BEGIN
  IF p_delta IS NULL OR p_delta = 0 OR abs(p_delta) > 1000 THEN RAISE EXCEPTION 'invalid_quantity'; END IF;
  IF p_variant_id IS NOT NULL THEN
    UPDATE equipment_variants SET stock = stock + p_delta
     WHERE id = p_variant_id AND product_id = p_product_id AND stock + p_delta >= 0
    RETURNING stock, size INTO v_stock, v_size;
  ELSE
    UPDATE equipment_products SET stock = stock + p_delta
     WHERE id = p_product_id AND stock + p_delta >= 0
       AND NOT EXISTS (SELECT 1 FROM equipment_variants WHERE product_id = p_product_id)
    RETURNING stock INTO v_stock;
  END IF;
  IF v_stock IS NULL THEN RAISE EXCEPTION 'stock_negative'; END IF;
  INSERT INTO stock_movements (product_id, variant_id, size, delta, stock_after, reason, note)
  VALUES (p_product_id, p_variant_id, v_size, p_delta, v_stock, p_reason, NULLIF(btrim(p_note), ''));
  RETURN jsonb_build_object('stock', v_stock, 'reserved', _reserved_units(p_product_id, p_variant_id));
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_stock_movements(p_limit INTEGER DEFAULT 30) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.created_at DESC, m.id DESC), '[]'::JSONB) FROM (
    SELECT s.*, p.name, p.brand FROM stock_movements s JOIN equipment_products p ON p.id = s.product_id
     ORDER BY s.created_at DESC, s.id DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 30), 1), 200)
  ) m;
$$ LANGUAGE sql STABLE;

-- ---------- Guías de tallas ----------
CREATE OR REPLACE FUNCTION list_size_guides(p_only_active BOOLEAN DEFAULT TRUE) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY g.brand, g.measure, g.name), '[]'::JSONB)
    FROM size_guides g WHERE g.active OR NOT COALESCE(p_only_active, TRUE);
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION admin_save_size_guide(p JSONB) RETURNS UUID AS $$
DECLARE
  v_id UUID := NULLIF(p->>'id', '')::UUID;
BEGIN
  IF v_id IS NULL THEN
    INSERT INTO size_guides (name, brand, measure, audience, sizes, source, notes, active)
    VALUES (btrim(p->>'name'), btrim(p->>'brand'), p->>'measure', COALESCE(p->>'audience', 'adulto'), p->'sizes',
            NULLIF(btrim(p->>'source'), ''), NULLIF(btrim(p->>'notes'), ''), COALESCE((p->>'active')::BOOLEAN, TRUE))
    RETURNING id INTO v_id;
  ELSE
    UPDATE size_guides SET name = btrim(p->>'name'), brand = btrim(p->>'brand'), measure = p->>'measure',
      audience = COALESCE(p->>'audience', 'adulto'), sizes = p->'sizes', source = NULLIF(btrim(p->>'source'), ''),
      notes = NULLIF(btrim(p->>'notes'), ''), active = COALESCE((p->>'active')::BOOLEAN, TRUE)
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  END IF;
  RETURN v_id;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION admin_delete_size_guide(p_id UUID) RETURNS BOOLEAN AS $$
BEGIN
  DELETE FROM size_guides WHERE id = p_id;
  RETURN FOUND;
END;
$$ LANGUAGE plpgsql;

-- ---------- Avisos de stock ----------
-- Devuelve 'created', 'exists', 'in_stock', 'not_found' o 'too_many'.
CREATE OR REPLACE FUNCTION create_stock_alert(p_product_id UUID, p_variant_id UUID, p_email TEXT) RETURNS TEXT AS $$
DECLARE
  v_stock INTEGER;
  v_email TEXT := lower(btrim(p_email));
BEGIN
  SELECT CASE WHEN p_variant_id IS NULL THEN COALESCE((SELECT SUM(v.stock) FROM equipment_variants v WHERE v.product_id = p.id), p.stock)
              ELSE (SELECT v.stock FROM equipment_variants v WHERE v.id = p_variant_id AND v.product_id = p.id) END
    INTO v_stock FROM equipment_products p WHERE p.id = p_product_id AND p.active;
  IF v_stock IS NULL THEN RETURN 'not_found'; END IF;
  IF v_stock > 0 THEN RETURN 'in_stock'; END IF;
  IF (SELECT count(*) FROM stock_alerts WHERE lower(email) = v_email AND notified_at IS NULL) >= 20 THEN RETURN 'too_many'; END IF;
  INSERT INTO stock_alerts (product_id, variant_id, email) VALUES (p_product_id, p_variant_id, v_email) ON CONFLICT DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'created' ELSE 'exists' END;
END;
$$ LANGUAGE plpgsql;

-- Reparte los avisos que ya se pueden mandar y los marca como enviados, para
-- que dos procesos no manden el mismo. Si el email falla se libera.
CREATE OR REPLACE FUNCTION claim_stock_alerts(p_limit INTEGER DEFAULT 50) RETURNS JSONB AS $$
  WITH due AS (
    SELECT a.id FROM stock_alerts a
      JOIN equipment_products p ON p.id = a.product_id AND p.active
      LEFT JOIN equipment_variants v ON v.id = a.variant_id
     WHERE a.notified_at IS NULL
       AND CASE WHEN a.variant_id IS NOT NULL THEN v.stock > 0
                ELSE COALESCE((SELECT SUM(x.stock) FROM equipment_variants x WHERE x.product_id = p.id), p.stock) > 0 END
     ORDER BY a.created_at LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
       FOR UPDATE OF a SKIP LOCKED
  ), sent AS (
    UPDATE stock_alerts a SET notified_at = NOW() FROM due WHERE a.id = due.id
    RETURNING a.id, a.email, a.product_id, a.variant_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', s.id, 'email', s.email, 'size', v.size, 'color', v.color, 'name', p.name, 'brand', p.brand,
    'slug', p.slug, 'category', p.category, 'image', p.images[1], 'price', COALESCE(v.price, p.price)
  )), '[]'::JSONB)
  FROM sent s JOIN equipment_products p ON p.id = s.product_id LEFT JOIN equipment_variants v ON v.id = s.variant_id;
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION release_stock_alert(p_id UUID) RETURNS VOID AS $$
  UPDATE stock_alerts SET notified_at = NULL WHERE id = p_id;
$$ LANGUAGE sql VOLATILE;

-- ---------- Búsquedas sin resultado ----------
CREATE OR REPLACE FUNCTION log_search_miss(p_term TEXT) RETURNS VOID AS $$
  INSERT INTO search_misses (term) VALUES (left(btrim(p_term), 60))
  ON CONFLICT (term) DO UPDATE SET hits = search_misses.hits + 1, last_at = NOW();
$$ LANGUAGE sql VOLATILE;

CREATE OR REPLACE FUNCTION admin_search_misses(p_limit INTEGER DEFAULT 20) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(m)), '[]'::JSONB) FROM (
    SELECT term, hits, last_at FROM search_misses ORDER BY hits DESC, last_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
  ) m;
$$ LANGUAGE sql STABLE;

-- ---------- Tareas diarias ----------
-- «Más vendidos»: unidades pagadas de los últimos p_days días.
CREATE OR REPLACE FUNCTION refresh_units_sold(p_days INTEGER DEFAULT 90) RETURNS INTEGER AS $$
DECLARE
  n INTEGER;
BEGIN
  WITH sold AS (
    SELECT i.product_id, SUM(i.quantity)::INTEGER AS units
      FROM order_items i JOIN orders o ON o.id = i.order_id
     WHERE o.status IN ('paid','completed') AND o.paid_at > NOW() - make_interval(days => p_days) AND i.product_id IS NOT NULL
     GROUP BY i.product_id
  ), next AS (
    SELECT p.id, COALESCE(s.units, 0) AS units FROM equipment_products p LEFT JOIN sold s ON s.product_id = p.id
  )
  UPDATE equipment_products p SET units_sold = next.units FROM next WHERE next.id = p.id AND p.units_sold <> next.units;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$ LANGUAGE plpgsql;

-- Los emails de los avisos no se guardan más de lo necesario.
CREATE OR REPLACE FUNCTION purge_catalog_data() RETURNS VOID AS $$
  DELETE FROM stock_alerts WHERE notified_at < NOW() - INTERVAL '30 days' OR created_at < NOW() - INTERVAL '6 months';
  DELETE FROM search_misses WHERE last_at < NOW() - INTERVAL '12 months';
$$ LANGUAGE sql VOLATILE;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'equipment_price_track()', 'equipment_offer_since()', 'reference_price(uuid, timestamptz)', '_text_array(jsonb)',
    '_reserved_units(uuid, uuid)', '_admin_product(equipment_products)', 'admin_get_product(uuid)',
    'admin_list_products(text, text, integer, integer)', 'admin_save_product(jsonb)', 'admin_set_product_active(uuid, boolean)',
    'admin_delete_product(uuid)', 'admin_find_by_code(text)', 'admin_adjust_stock(uuid, uuid, integer, text, text)',
    'admin_stock_movements(integer)', 'list_size_guides(boolean)', 'admin_save_size_guide(jsonb)', 'admin_delete_size_guide(uuid)',
    'create_stock_alert(uuid, uuid, text)', 'claim_stock_alerts(integer)', 'release_stock_alert(uuid)', 'log_search_miss(text)',
    'admin_search_misses(integer)', 'refresh_units_sold(integer)', 'purge_catalog_data()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

-- ---------- 7. Fotos y blog ----------
-- Carpeta pública de lectura; solo el servidor sube (no hay políticas de escritura).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('productos', 'productos', TRUE, 4194304, ARRAY['image/webp','image/jpeg','image/png','application/pdf'])
    -- Si ya existe, conserva lo que admitía y añade el PDF de los manuales
    ON CONFLICT (id) DO UPDATE
      SET allowed_mime_types = ARRAY(SELECT DISTINCT unnest(buckets.allowed_mime_types || EXCLUDED.allowed_mime_types))
      WHERE buckets.allowed_mime_types IS NOT NULL;
  END IF;
END $$;

-- Los artículos que escribe la IA quedan en borrador hasta que alguien los revisa.
DO $$
BEGIN
  IF to_regclass('public.blog_posts') IS NULL THEN RETURN; END IF;
  ALTER TABLE blog_posts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published'));
  DROP POLICY IF EXISTS "blog_posts_public_read" ON blog_posts;
  CREATE POLICY "blog_posts_public_read" ON blog_posts FOR SELECT USING (status = 'published');
END $$;
