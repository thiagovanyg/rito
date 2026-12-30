import { useMemo } from 'react';

/** Formatação *negrito*, _itálico_ e ~riscado~ do WhatsApp sem HTML injetado. */
export function TextoWhatsapp({ texto }: { texto: string }) {
  const partes = useMemo(() => {
    const out: React.ReactNode[] = [];
    const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let i = 0;
    while ((m = re.exec(texto))) {
      if (m.index > last) out.push(texto.slice(last, m.index));
      const inner = m[0].slice(1, -1);
      const k = `w${i++}`;
      if (m[0][0] === '*') out.push(<strong key={k}>{inner}</strong>);
      else if (m[0][0] === '_') out.push(<em key={k}>{inner}</em>);
      else out.push(<s key={k}>{inner}</s>);
      last = m.index + m[0].length;
    }
    if (last < texto.length) out.push(texto.slice(last));
    return out;
  }, [texto]);
  return <span className="whitespace-pre-wrap break-words">{partes}</span>;
}
