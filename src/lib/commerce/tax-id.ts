/** NIF, NIE y CIF españoles: formato y letra o dígito de control. */
const LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

export const cleanTaxId = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^ES(?=[A-Z0-9]{9}$)/, "");

export function isValidTaxId(value: string): boolean {
  const id = cleanTaxId(value);

  const person = id.match(/^([XYZ]?)(\d{7,8})([A-Z])$/);
  if (person && person[1].length + person[2].length === 8) {
    const n = Number(`${{ "": "", X: "0", Y: "1", Z: "2" }[person[1] as "" | "X" | "Y" | "Z"]}${person[2]}`);
    return LETTERS[n % 23] === person[3];
  }

  const company = id.match(/^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/);
  if (!company) return false;
  const digits = [...company[2]].map(Number);
  const sum = digits.reduce((s, d, i) => {
    if (i % 2) return s + d;
    const twice = d * 2;
    return s + (twice > 9 ? twice - 9 : twice);
  }, 0);
  const control = (10 - (sum % 10)) % 10;
  const letter = "JABCDEFGHI"[control];
  // Unas sociedades llevan letra, otras número y otras admiten los dos
  if ("PQRSNW".includes(company[1])) return company[3] === letter;
  if ("ABEH".includes(company[1])) return company[3] === String(control);
  return company[3] === letter || company[3] === String(control);
}
