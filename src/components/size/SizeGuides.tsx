import { useEffect, useState } from "react";
import SizeGuideTool from "./SizeGuideTool";
import { MEASURES, type SizeGuide } from "../../lib/catalog/size-guides";
import type { MeasureKind } from "../../lib/catalog/equipment-categories";
import { brandSlug } from "../../lib/catalog/brands";

const ORDER: MeasureKind[] = ["cabeza", "mano", "pie", "pecho", "cintura"];
const WHO = { adulto: "", mujer: " · mujer", infantil: " · niño" } as const;

/** Las tablas de todas las marcas: se elige qué se mide y la marca. */
export default function SizeGuides({ guides, helpUrl, initialBrand = null }: { guides: SizeGuide[]; helpUrl: string; initialBrand?: string | null }) {
  const [measure, setMeasure] = useState<MeasureKind>("cabeza");
  const [brand, setBrand] = useState<string | null>(null);

  useEffect(() => {
    const fromHash = () => {
      const h = location.hash.slice(1) as MeasureKind;
      if (ORDER.includes(h)) setMeasure(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  const options = guides.filter((g) => g.measure === measure);
  const guide = options.find((g) => g.id === brand) ?? options.find((g) => brandSlug(g.brand) === initialBrand) ?? options[0] ?? null;

  return (
    <div className="sg">
      <div className="sg__tabs" role="tablist" aria-label="Qué quieres medir">
        {ORDER.map((m) => (
          <button
            key={m} type="button" role="tab" id={`sg-${m}`} aria-selected={m === measure} aria-controls="sg-panel" tabIndex={m === measure ? 0 : -1}
            onClick={() => { setMeasure(m); history.replaceState(history.state, "", `#${m}`); }}
            onKeyDown={(e) => {
              const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              const next = ORDER[(ORDER.indexOf(measure) + d + ORDER.length) % ORDER.length];
              setMeasure(next);
              document.getElementById(`sg-${next}`)?.focus();
            }}
          >{MEASURES[m].title.split(":")[0]}</button>
        ))}
      </div>
      <section className="sg__panel" id="sg-panel" role="tabpanel" aria-labelledby={`sg-${measure}`}>
        <header className="sg__head">
          <h2 className="sub-title">{MEASURES[measure].title}</h2>
          {options.length > 1 && (
            <label>Marca{" "}
              <select className="input" value={guide?.id} onChange={(e) => setBrand(e.target.value)}>
                {options.map((g) => <option key={g.id} value={g.id}>{g.brand}{WHO[g.audience]}</option>)}
              </select>
            </label>
          )}
          {options.length === 1 && <b>{guide?.brand}{guide && WHO[guide.audience]}</b>}
        </header>
        <SizeGuideTool key={`${measure}-${guide?.id}`} measure={measure} guide={guide} helpUrl={helpUrl} />
      </section>
    </div>
  );
}
