/**
 * Archived source snapshots, served byte for byte from rules/evidence/snapshots at
 * /evidence/archive/<sha256>.<format>.gz (archivePath in evidence.ts). The name is the SHA-256 of
 * the fetched page; the file is its gzip, which the viewer decompresses and checks against the
 * name before showing it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import { archivePath } from "../../../../../api/src/customs/evidence";
import { SERVED_EVIDENCE } from "../../../lib/rules";

// Astro builds from apps/web; snapshot paths in the manifest are relative to the repository root.
const REPO_ROOT = resolve(process.cwd(), "../..");

export const getStaticPaths = (() =>
  Object.values(SERVED_EVIDENCE).map(({ source, snapshot }) => ({
    params: { file: archivePath(snapshot.sha256, source.format).split("/").pop() },
    props: { path: snapshot.path },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  new Response(readFileSync(resolve(REPO_ROOT, (props as { path: string }).path)), {
    headers: { "Content-Type": "application/gzip" },
  });
