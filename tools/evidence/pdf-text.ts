/**
 * The text layer of an archived PDF, as the evidence checks read it: pdf.js text items joined by
 * a space, pages joined by a space, whitespace-normalised. The capture tool renders exactly this
 * text for its highlighted crop, so a quote found here is the quote shown.
 */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { normalizeText } from "../../apps/api/src/customs/evidence.js";

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  await doc.destroy();
  return normalizeText(pages.join(" "));
}
