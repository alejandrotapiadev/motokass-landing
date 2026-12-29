import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/admin/csv";
import { dayTitle, moneyInput, parseMoney, shortDay, when, whatsappPhone } from "@/lib/admin/format";
import { isUuid, pageNumber } from "@/lib/admin/panel";
import { quickPeriods, readPeriod } from "@/lib/admin/periods";
import { parseSizes, readGuide, sizesToText } from "@/lib/admin/size-guide-form";
import { cutoffText, todayTasks } from "@/lib/admin/today";
import { adminReturnPath, createAdminToken, isAdminPassword, isAdminToken } from "@/lib/adminSession";
import { photoJpeg } from "@/lib/catalog/images";
import type { Dashboard } from "@/lib/commerce/orders-repo";
import { isSameOrigin } from "@/lib/origin";

const NOW = Date.UTC(2027, 0, 11, 9); // lunes 11 de enero de 2027, 10:00 en Madrid
const now = new Date(NOW);

describe("acceso al panel", () => {
  it("el token vale una jornada y solo con la misma contraseña", () => {
    const token = createAdminToken(NOW, "clave");
    expect(isAdminToken(token, NOW + 3_600_000, "clave")).toBe(true);
    expect(isAdminToken(token, NOW + 13 * 3_600_000, "clave")).toBe(false);
    expect(isAdminToken(token, NOW, "otra")).toBe(false);
  });

  it("alargar la caducidad a mano invalida la firma", () => {
    const [, signature] = createAdminToken(NOW, "clave").split(".");
    expect(isAdminToken(`${NOW + 99 * 3_600_000}.${signature}`, NOW, "clave")).toBe(false);
    expect(isAdminToken("basura", NOW, "clave")).toBe(false);
    expect(isAdminToken(undefined, NOW, "clave")).toBe(false);
  });

  it("sin contraseña configurada no entra nadie, ni con el campo vacío", () => {
    expect(isAdminPassword("", "")).toBe(false);
    expect(isAdminToken(createAdminToken(NOW, ""), NOW, "")).toBe(false);
    expect(isAdminPassword("clave", "clave")).toBe(true);
    expect(isAdminPassword("clave ", "clave")).toBe(false);
  });

  it("después de entrar solo vuelve a páginas del panel", () => {
    expect(adminReturnPath("/admin/pedidos/1?x=2")).toBe("/admin/pedidos/1?x=2");
    for (const bad of [null, "", "https://otra.web", "//otra.web", "/admin//otra.web", "/admin/logout", "/admin/api/stock", "/carrito", "/admin/\\otra.web"]) {
      expect(adminReturnPath(bad), String(bad)).toBe("/admin/hoy");
    }
  });

  it("un formulario de otra web no puede cambiar nada", () => {
    // El navegador simulado no deja escribir la cabecera Origin
    const post = (origin: string | null = null) => ({ url: "https://www.motokass.com/admin/pedidos/1", headers: { get: () => origin } }) as unknown as Request;
    expect(isSameOrigin(post("https://www.motokass.com"))).toBe(true);
    expect(isSameOrigin(post("https://otra.web"))).toBe(false);
    expect(isSameOrigin(post())).toBe(false);
  });

  it("ninguna página ni ruta del panel se queda sin comprobar la sesión", () => {
    const root = path.resolve(__dirname, "../../src/pages/admin");
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(astro|ts)$/.test(f));
    const open = files.filter((f) => !/openPanel\(Astro\)|isAdmin\(/.test(readFileSync(path.join(root, f), "utf8")));
    expect(files.length).toBeGreaterThan(20);
    expect(open.filter((f) => f !== "logout.astro")).toEqual([]);
  });
});

describe("fechas, dinero y teléfonos", () => {
  it("fechas cortas en hora de Madrid", () => {
    expect(when("2027-01-11T08:05:00Z", now)).toBe("hoy 09:05");
    expect(when("2027-01-10T23:30:00Z", now)).toBe("hoy 00:30");
    expect(when("2027-01-10T10:00:00Z", now)).toBe("ayer 11:00");
    expect(when("2027-01-09T10:00:00Z", now)).toBe("sáb 09, 11:00");
    expect(when("2026-12-20T10:00:00Z", now)).toBe("20 dic 2026");
    expect(when(null, now)).toBe("—");
    expect(shortDay("2027-02-03", now)).toBe("3 feb");
    expect(dayTitle("2027-01-12", now)).toBe("Mañana");
    expect(dayTitle("2027-01-14", now)).toBe("Jueves 14 de enero");
  });

  it("lee los importes como los escribe la gente", () => {
    for (const [text, value] of [["4,95", 4.95], ["4.95 €", 4.95], ["1.249,90", 1249.9], ["1.249", 1249], [" 99 ", 99], ["0", 0]] as const) expect(parseMoney(text), text).toBe(value);
    for (const bad of ["", null, "abc", "-5", "4,955", "1,2,3"]) expect(parseMoney(bad), String(bad)).toBeNull();
    expect(moneyInput(1249.9)).toBe("1249,90");
    expect(parseMoney(moneyInput(284.85))).toBe(284.85);
  });

  it("solo ofrece WhatsApp a móviles", () => {
    expect(whatsappPhone("600 111 222")).toBe("34600111222");
    expect(whatsappPhone("+34 600-111-222")).toBe("34600111222");
    expect(whatsappPhone("0034600111222")).toBe("34600111222");
    expect(whatsappPhone("+351 912 345 678")).toBe("351912345678");
    expect(whatsappPhone("920 35 40 50")).toBeNull();
    expect(whatsappPhone(null)).toBeNull();
  });

  it("páginas e identificadores de la dirección", () => {
    const page = (v: string) => pageNumber(new URL(`https://x.test/?pagina=${v}`));
    expect([page("3"), page("0"), page("-2"), page("abc"), page("2.9")]).toEqual([3, 1, 1, 1, 2]);
    expect(isUuid("3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b")).toBe(true);
    expect(isUuid("1; DROP TABLE orders")).toBe(false);
  });
});

describe("hoy", () => {
  const quiet: Dashboard = {
    to_prepare: 0, in_transit: 0, shipped_today: 0, ready_pickup: 0, pickup_overdue: 0, attention: 0, pending_payment: 0, returns_open: 0, withdrawals_open: 0, reviews_pending: 0,
    products_live: 0, products_draft: 0, low_stock: 0, alerts_waiting: 0, sales_today: { orders: 0, total: 0 }, sales_7d: { orders: 0, total: 0 }, sales_30d: { orders: 0, total: 0 },
  };

  it("sin nada pendiente no inventa tareas", () => expect(todayTasks(quiet, 0)).toEqual([]));

  it("primero lo urgente, y un desistimiento no se cuenta dos veces", () => {
    const tasks = todayTasks({ ...quiet, to_prepare: 3, attention: 1, returns_open: 3, withdrawals_open: 1 }, 2);
    expect(tasks.map((t) => t.title)).toEqual(["1 pedido que revisar", "1 cliente ha desistido", "3 pedidos por preparar", "2 cambios o devoluciones", "2 citas por confirmar"]);
    expect(tasks.map((t) => t.urgent)).toEqual([true, true, false, false, false]);
  });

  it("la hora de corte cambia el viernes y no hay envíos el domingo", () => {
    expect(cutoffText(now)).toBe("Lo que se pague antes de las 13:00 sale hoy.");
    expect(cutoffText(new Date("2027-01-11T12:30:00Z"))).toContain("Corte de las 13:00 pasado");
    expect(cutoffText(new Date("2027-01-15T10:30:00Z"))).toBe("Lo que se pague antes de las 12:00 sale hoy.");
    expect(cutoffText(new Date("2027-01-17T10:00:00Z"))).toBe("Hoy no salen envíos.");
  });
});

describe("facturas para la gestoría", () => {
  it("meses y trimestres completos, también al cambiar de año", () => {
    const p = Object.fromEntries(quickPeriods("2027-02-14").map((x) => [x.label, `${x.period.from} ${x.period.to}`]));
    expect(p).toEqual({
      "Este mes": "2027-02-01 2027-02-28", "Mes pasado": "2027-01-01 2027-01-31", "Este trimestre": "2027-01-01 2027-03-31",
      "Trimestre pasado": "2026-10-01 2026-12-31", "Este año": "2027-01-01 2027-12-31",
    });
  });

  it("con fechas imposibles o del revés usa el mes en curso", () => {
    const month = { from: "2027-02-01", to: "2027-02-28" };
    expect(readPeriod(new URLSearchParams("desde=2026-10-01&hasta=2026-12-31"), "2027-02-14")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(readPeriod(new URLSearchParams("desde=2026-12-31&hasta=2026-10-01"), "2027-02-14")).toEqual(month);
    expect(readPeriod(new URLSearchParams("desde=hola"), "2027-02-14")).toEqual(month);
  });

  it("el CSV se abre bien en Excel en español y no ejecuta lo que escriba un cliente", () => {
    expect(toCsv([["Número", "Base"], ["T2027-00001", 82.64], ['=HYPERLINK("x")', null], ["a;b", undefined]])).toBe(
      '﻿Número;Base\r\nT2027-00001;82,64\r\n"\'=HYPERLINK(""x"")";\r\n"a;b";\r\n',
    );
  });
});

describe("guías de tallas escritas a mano", () => {
  it("lee las formas habituales y las vuelve a escribir igual", () => {
    const r = parseSizes("s 55-56\nM 57 a 58\n\nL 59,5 cm (EU 42)", "cabeza");
    expect(r).toEqual({ sizes: [{ size: "S", min: 55, max: 56, extra: null }, { size: "M", min: 57, max: 58, extra: null }, { size: "L", min: 59.5, max: 59.5, extra: "EU 42" }] });
    expect("sizes" in r && sizesToText(r.sizes)).toBe("S 55-56\nM 57-58\nL 59,5 (EU 42)");
  });

  it("dice qué línea está mal", () => {
    const error = (text: string) => { const r = parseSizes(text, "cabeza"); return "error" in r ? r.error : null; };
    expect(error("M grande")).toContain("No entiendo «M grande»");
    expect(error("M 58-57")).toContain("mayor que la segunda");
    expect(error("M 5-6")).toContain("la medida no cuadra");
    expect(error("M 57-58\nm 59-60")).toContain("repetida");
    expect(error("  ")).toBe("Escribe al menos una talla.");
  });

  it("no se guarda una tabla sin decir de dónde sale", () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ measure: "cabeza", audience: "adulto", name: "Cascos", brand: "Marca", sizes: "M 57-58" })) form.set(k, v);
    expect(readGuide(form)).toEqual({ error: expect.stringContaining("de dónde sale") });
    form.set("source", "Catálogo 2027");
    expect(readGuide(form)).toMatchObject({ guide: { id: null, brand: "Marca", source: "Catálogo 2027", notes: null } });
  });
});

it("en los emails la foto va en JPEG: Outlook no enseña WebP", () => {
  expect(photoJpeg("https://x.supabase.co/productos/abc-t-1600.webp")).toBe("https://x.supabase.co/productos/abc-t-400.jpg");
  expect(photoJpeg("/img/otra.png")).toBe("/img/otra.png");
});
