export type Item = { sifra: string; kategorija: string; naziv: string; model?: string; jm: string; napomena: string; active?: boolean };
export const validSifra = (s: string) => s.length > 0 && s.length <= 60 && !s.includes("/") && s !== "." && s !== ".." && !/^__.*__$/.test(s);
