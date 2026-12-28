// S-14・S-15 の本文の表示（06 の 9.1）：題名・版と制定日・目次・各条。幅は 720px
import type { LegalDocument } from "./types";

export function LegalArticle({ doc }: { doc: LegalDocument }) {
  return (
    <article className="mx-auto w-full max-w-[720px] px-6 py-10 leading-relaxed text-zinc-800">
      <h1 className="text-2xl font-semibold">{doc.title}</h1>
      <p className="mt-1 text-sm text-zinc-500">
        版 {doc.version} ・ {doc.date} 制定
      </p>
      <p className="mt-6">{doc.lead}</p>

      <nav aria-label="目次" className="mt-6 rounded border border-zinc-200 bg-zinc-50 px-4 py-3">
        <ol className="space-y-1 text-sm">
          {doc.sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="text-blue-700 underline">
                {s.heading}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {doc.sections.map((s) => (
        <section key={s.id} id={s.id} className="mt-8 scroll-mt-4">
          <h2 className="text-lg font-semibold">{s.heading}</h2>
          {s.body.map((part, i) =>
            typeof part === "string" ? (
              <p key={i} className="mt-2">
                {part}
              </p>
            ) : (
              <ul key={i} className="mt-2 list-disc space-y-1 pl-6">
                {part.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            ),
          )}
        </section>
      ))}
    </article>
  );
}
