/** 規約・ポリシーの 1 つの条（見出しと本文） */
export type LegalSection = {
  /** 目次のリンク先（英小文字と - だけ） */
  id: string;
  heading: string;
  /** 段落。文字列は 1 段落、文字列の配列は箇条書き */
  body: (string | string[])[];
};

/** 規約・ポリシーの文書（S-14・S-15。06 の 9.1） */
export type LegalDocument = {
  title: string;
  /** 版（利用規約は Go の TERMS_VERSION と同じ値にする。03 の 4.1） */
  version: string;
  /** 制定日・改定日（例：2027年1月4日） */
  date: string;
  /** 前書き */
  lead: string;
  sections: LegalSection[];
};
