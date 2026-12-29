/** Estado compartido y campos del editor de producto. */
import { createContext, useContext } from "react";
import type { FieldErrors, ProductForm } from "../../lib/catalog/product-form";

export interface Editor {
  form: ProductForm;
  /** Cambia varios campos a la vez; con una función si dependen de lo que haya en ese momento. */
  patch: (change: Partial<ProductForm> | ((form: ProductForm) => Partial<ProductForm>)) => void;
  errors: FieldErrors;
}

export const EditorContext = createContext<Editor>(null!);
export const useEditor = (): Editor => useContext(EditorContext);

type TextKey = { [K in keyof ProductForm]: ProductForm[K] extends string ? K : never }[keyof ProductForm];

interface Common {
  name: TextKey;
  label: string;
  hint?: React.ReactNode;
  full?: boolean;
  /** Obligatorio para publicar: se marca mientras esté vacío. */
  need?: boolean;
}

function useField({ name, need, full }: Common) {
  const { form, patch, errors } = useEditor();
  const error = errors[name];
  return {
    error,
    className: ["field", full && "full", need && !form[name].trim() && "is-needed"].filter(Boolean).join(" "),
    control: {
      value: form[name],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => patch({ [name]: e.target.value }),
      "aria-invalid": error ? (true as const) : undefined,
    },
  };
}

const Below = ({ error, hint }: { error?: string; hint?: React.ReactNode }) => (error ? <span className="field__error">{error}</span> : hint ? <small>{hint}</small> : null);

type TextProps = Common & { rows?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name" | "value" | "onChange">;

export function Text({ name, label, hint, full, need, rows, ...input }: TextProps) {
  const { error, className, control } = useField({ name, label, need, full });
  return (
    <label className={className}>
      {label}
      {rows ? <textarea rows={rows} maxLength={input.maxLength} placeholder={input.placeholder} {...control} /> : <input autoComplete="off" {...input} {...control} />}
      <Below error={error} hint={hint} />
    </label>
  );
}

export function Select({ name, label, hint, full, need, empty, options }: Common & { empty: string; options: { value: string; label: string }[] }) {
  const { error, className, control } = useField({ name, label, need, full });
  return (
    <label className={className}>
      {label}
      <select {...control}>
        <option value="">{empty}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <Below error={error} hint={hint} />
    </label>
  );
}
