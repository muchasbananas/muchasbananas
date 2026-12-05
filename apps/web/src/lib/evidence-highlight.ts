/**
 * Finds a quote in a parsed source document and wraps it in `<mark data-evidence>` elements.
 * The evidence viewer (/evidence/view/) runs it on the archived copy in the reader's browser, and
 * the capture tool (tools/evidence/capture.ts) runs it in Playwright to prove, before anything is
 * written, that the viewer will find every quote.
 *
 * The text it searches is the text a sighted reader sees, built the same way as
 * htmlToVisibleText() and normalizeText() in apps/api/src/customs/evidence.ts: scripts, styles,
 * screen-reader-only duplicates (`hidden`) and elements with an inline `display:none`
 * (`hiddenStyle`) are skipped, every element boundary is a space, and whitespace collapses. The
 * build checks quotes against that text; keep the two in step.
 *
 * Self-contained on purpose: the capture tool sends its source text to the page, so it must not
 * refer to anything outside its own body.
 */
export interface MarkQuoteArgs {
  quote: string;
  emphasis: readonly string[];
  /** HIDDEN_CLASSES from evidence.ts. */
  hidden: readonly string[];
  /** Source of a case-insensitive RegExp tested against each element's `style` attribute. */
  hiddenStyle?: string;
}

export interface MarkQuoteResult {
  ok: boolean;
  error?: string;
  /** Number of `<mark>` elements inserted, in document order. */
  marks: number;
}

export function markQuote(doc: Document, args: MarkQuoteArgs): MarkQuoteResult {
  const hiddenStyle = args.hiddenStyle ? new RegExp(args.hiddenStyle, "i") : null;
  const norm = (s: string) => s.replace(/[   ]/g, " ").replace(/­/g, "").replace(/\s+/g, " ").trim();
  const isHidden = (el: Element | null): boolean => {
    for (let e = el; e; e = e.parentElement) {
      if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(e.tagName)) return true;
      if (args.hidden.some((c) => e.classList.contains(c))) return true;
      if (hiddenStyle?.test(e.getAttribute("style") ?? "")) return true;
    }
    return false;
  };
  if (!doc.body) return { ok: false, error: "document has no body", marks: 0 };
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!isHidden(n.parentElement)) nodes.push(n as Text);
  }
  // Concatenate with a virtual space between nodes, collapsing whitespace, keeping a map back.
  let text = "";
  const map: ({ node: number; offset: number } | null)[] = [];
  const push = (ch: string, pos: { node: number; offset: number } | null) => {
    if (/\s/.test(ch)) {
      if (text.length === 0 || text.endsWith(" ")) return;
      text += " ";
      map.push(pos);
      return;
    }
    text += ch;
    map.push(pos);
  };
  nodes.forEach((node, ni) => {
    push(" ", null);
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      const raw = data[i] ?? "";
      if (raw === "­") continue;
      push(/[   ]/.test(raw) ? " " : raw, { node: ni, offset: i });
    }
  });
  const q = norm(args.quote);
  const start = text.indexOf(q);
  if (start < 0) return { ok: false, error: "quote not found in visible text", marks: 0 };
  const emph = new Array<boolean>(q.length).fill(false);
  for (const e of args.emphasis) {
    const at = q.indexOf(norm(e));
    if (at < 0) return { ok: false, error: `emphasis not in quote: ${e}`, marks: 0 };
    for (let i = at; i < at + norm(e).length; i++) emph[i] = true;
  }
  // Runs of characters per node with the same emphasis flag.
  type Run = { node: number; from: number; to: number; emph: boolean };
  const runs: Run[] = [];
  for (let i = 0; i < q.length; i++) {
    const pos = map[start + i];
    if (!pos) continue;
    const last = runs[runs.length - 1];
    if (last && last.node === pos.node && last.to === pos.offset && last.emph === emph[i]) {
      last.to = pos.offset + 1;
    } else if (last && last.node === pos.node && last.emph === emph[i] && pos.offset > last.to) {
      // Collapsed whitespace inside one node: extend over it.
      last.to = pos.offset + 1;
    } else {
      runs.push({ node: pos.node, from: pos.offset, to: pos.offset + 1, emph: !!emph[i] });
    }
  }
  // Wrap from the end so earlier offsets in the same node stay valid.
  for (const r of [...runs].reverse()) {
    const node = nodes[r.node];
    if (!node) continue;
    const range = doc.createRange();
    range.setStart(node, r.from);
    range.setEnd(node, r.to);
    const mark = doc.createElement("mark");
    mark.setAttribute("data-evidence", r.emph ? "emphasis" : "quote");
    mark.setAttribute(
      "style",
      r.emph
        ? "background:#ffd43b;color:#000;font-weight:700;box-shadow:0 0 0 1px #f08c00"
        : "background:#fff3bf;color:#000",
    );
    range.surroundContents(mark);
  }
  return { ok: true, marks: runs.length };
}

/**
 * An archived JSON response as the viewer shows it: its text, as served, in one <pre>. The build
 * reads the same text (archivedText("json", …) in evidence.ts), so markQuote finds the quotes it
 * checked. Self-contained, like markQuote.
 */
export function jsonAsHtml(json: string): string {
  const text = json.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<!DOCTYPE html><html><head><title>Archived JSON response</title></head><body><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${text}</pre></body></html>`;
}
