// GTA V Asset Browser (P13-3/P13-5). Deliberately separate from the
// GTA SA views: own route, own backend commands, read-only sources.
// Binary RSC7 shows metadata + name strings + honest diagnostics;
// only CW-XML deep parses produce preview geometry (no fake models).

import {
  gta5ConvertBatch, gta5ConvertBenchmark, gta5ConvertCancel,
  gta5ConvertExport, gta5ConvertInspect, gta5InspectPath, gta5OpenPath,
} from "../lib/api";
import type { ViewContext } from "../lib/context";
import type {
  BatchResult,
  ConvertExportResult,
  ConvertInspectResult,
  ConvertOptions,
  Gta5InspectResult,
  Gta5OpenResult,
  Gta5ResourceSummary,
} from "../lib/types";
import { Gta5Preview, type Gta5PreviewGeometry } from "../three/gta5-preview";
import { el, replace } from "../ui/dom";

interface DrawableLike {
  name?: string | null;
  bounds?: { box_min?: number[] | null; box_max?: number[] | null };
  materials?: {
    name: string;
    shader_file?: string | null;
    parameters?: { name: string; kind: string; texture_name?: string | null }[];
  }[];
  embedded_textures?: { name: string; width?: number | null; height?: number | null; format?: string | null }[];
  models?: {
    lod: string;
    has_skin: boolean;
    geometries: {
      shader_index: number | null;
      positions: number[][];
      normals: number[][];
      colours0: number[][];
      indices: number[];
    }[];
  }[];
}

function drawablesOf(detail: Gta5InspectResult): DrawableLike[] {
  const resource = detail.deep?.resource as
    | { kind: string; drawables?: DrawableLike[] }
    | undefined;
  if (!resource) return [];
  if (resource.kind === "drawable") return [resource as DrawableLike];
  if (resource.kind === "drawable_dictionary") return resource.drawables ?? [];
  return [];
}

export function renderGta5(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Reader GTA V terpisah dari GTA SA · read-only · RPF terenkripsi tidak dikarang");

  let opened: Gta5OpenResult | null = null;
  let detail: Gta5InspectResult | null = null;
  let preview: Gta5Preview | null = null;

  const pathInput = el("input", {
    class: "input mono",
    placeholder: "Path file/folder GTA V, mis. D:\\\\MLO\\\\stream atau file .ydr.xml / .rpf",
    "aria-label": "Path GTA V",
    style: "flex:1;min-width:280px",
  }) as HTMLInputElement;
  const filterInput = el("input", {
    class: "input",
    placeholder: "Filter nama…",
    "aria-label": "Filter nama resource",
  }) as HTMLInputElement;
  const kindSelect = el("select", { class: "input", "aria-label": "Filter tipe" },
    el("option", { value: "", text: "Semua tipe" }),
    ...["ydr", "ydd", "yft", "ytd", "ybn", "ymap", "ytyp", "ymf", "rpf"].map((k) =>
      el("option", { value: k, text: k.toUpperCase() })),
  ) as HTMLSelectElement;
  const statusLine = el("div", { class: "notice-text", role: "status", "aria-live": "polite" });
  const listHost = el("div", {});
  const inspectorHost = el("div", {});
  const previewHost = el("div", {
    style: "height:420px;background:#232323;border:1px solid #3a3a3a;border-radius:6px;overflow:hidden",
    "aria-label": "Preview drawable GTA V",
  });

  const openButton = el("button", {
    class: "btn btn--accent", type: "button", text: "Buka (read-only)",
    onclick: () => void openPath(pathInput.value.trim()),
  });


  // ------------------------------------------------ Phase 14 conversion
  let convertPreview: Gta5Preview | null = null;
  let lastConvertInspect: ConvertInspectResult | null = null;
  let lastExport: ConvertExportResult | null = null;
  let lastBatch: BatchResult | null = null;
  const queue: string[] = [];
  const history: string[] = [];

  const folderInput = el("input", {
    class: "input mono", placeholder: "Folder ekspor pilihan pengguna, mis. D:\\\\Exports\\\\house",
    "aria-label": "Folder ekspor", style: "flex:1;min-width:260px",
  }) as HTMLInputElement;
  const basenameInput = el("input", {
    class: "input mono", placeholder: "Basename (kosong = nama resource)",
    "aria-label": "Basename ekspor",
  }) as HTMLInputElement;
  const scaleInput = el("input", {
    class: "input", type: "number", value: "1", step: "0.1", min: "0.01",
    "aria-label": "Skala uniform", style: "width:90px",
  }) as HTMLInputElement;
  const modelIdInput = el("input", {
    class: "input", type: "number", value: "0", min: "0", max: "65535",
    "aria-label": "Model ID COL", style: "width:100px",
  }) as HTMLInputElement;
  const uvFlipInput = el("input", { type: "checkbox", "aria-label": "UV V-flip" }) as HTMLInputElement;
  const dffInput = el("input", { type: "checkbox", checked: true, "aria-label": "Ekspor DFF" }) as HTMLInputElement;
  const txdInput = el("input", { type: "checkbox", checked: true, "aria-label": "Ekspor TXD" }) as HTMLInputElement;
  const colInput = el("input", { type: "checkbox", checked: true, "aria-label": "Ekspor COL" }) as HTMLInputElement;
  const txdFormatSelect = el("select", { class: "input", "aria-label": "Format TXD" },
    el("option", { value: "auto", text: "TXD auto" }),
    el("option", { value: "dxt1", text: "TXD DXT1" }),
    el("option", { value: "uncompressed", text: "TXD uncompressed" }),
  ) as HTMLSelectElement;
  const colVersionSelect = el("select", { class: "input", "aria-label": "Versi COL" },
    el("option", { value: "col3", text: "COL3" }),
    el("option", { value: "col2", text: "COL2" }),
  ) as HTMLSelectElement;
  const convertHost = el("div", {});
  const queueHost = el("div", {});
  const historyHost = el("div", {});
  const convertPreviewHost = el("div", {
    style: "height:320px;background:#232323;border:1px solid #3a3a3a;border-radius:6px;overflow:hidden;margin-top:10px",
    "aria-label": "Preview hasil konversi IR",
  });

  function convertOptions(overwrite: ConvertOptions["overwrite"] = []): ConvertOptions {
    return {
      scale: Number(scaleInput.value) || 1,
      uvVFlip: uvFlipInput.checked,
      lod: null,
      exportDff: dffInput.checked,
      exportTxd: txdInput.checked,
      exportCol: colInput.checked,
      txdFormat: txdFormatSelect.value,
      colVersion: colVersionSelect.value,
      modelId: Math.min(65535, Math.max(0, Number(modelIdInput.value) || 0)),
      overwrite,
    };
  }

  function selectedId(): string {
    if (!detail) throw new Error("pilih resource dulu (klik di daftar)");
    return detail.summary.id;
  }

  function pushHistory(text: string): void {
    history.unshift(`${new Date().toLocaleTimeString("id-ID")} · ${text}`);
    replace(historyHost,
      el("div", { class: "notice-text", text: "Riwayat konversi (sesi ini):" }),
      ...history.slice(0, 12).map((h) => el("div", { class: "notice-text mono", text: h })));
  }

  function renderQueue(): void {
    replace(queueHost,
      el("div", { class: "notice-text",
        text: queue.length
          ? `Antrean batch (${queue.length}): ${queue.join(" · ")}`
          : "Antrean batch kosong — tambah resource terpilih atau semua resource terbuka." }));
  }

  function renderConvertInspect(result: ConvertInspectResult): void {
    const children: HTMLElement[] = [
      el("div", { class: "notice-text",
        text: `Analisis ${result.source}: status sumber ${result.status}, ${result.assets.length} aset IR.` }),
    ];
    const src = detail?.summary.counts;
    for (const a of result.assets) {
      const m = a.metrics;
      children.push(el("div", { class: "notice-text", style: "margin-top:8px",
        text: `Aset ${a.name ?? "(tanpa nama)"} · kompatibilitas ${a.compat.status}` }));
      children.push(el("div", { class: "notice-text mono",
        text: `sumber: ${src ? `${src.geometries} geo/${src.vertices} vtx/${src.triangles} tri/${src.materials} mat/${src.textures} tex` : "?"} → hasil: ${m.submeshes} submesh/${m.vertices} vtx/${m.triangles} tri/${m.materials} mat/${m.textures} tex (${m.texturesWithPixels} berpiksel)/${m.collisionPrimitives} primitif collision/${m.entities} entity` }));
      for (const reason of a.compat.reasons) {
        children.push(el("div", { class: "notice-text", text: `· ${reason}` }));
      }
      for (const c of a.compat.checks) {
        children.push(el("div", { class: "notice-text mono",
          text: `[${c.verdict}] ${c.name}: ${c.actual} (batas ${c.limit}) — ${c.reason}` }));
      }
      if (a.materialNames.length) {
        children.push(el("div", { class: "notice-text", text: `Material: ${a.materialNames.join(", ")}` }));
      }
      if (a.textureNames.length) {
        children.push(el("div", { class: "notice-text", text: `Tekstur: ${a.textureNames.join(", ")}` }));
      }
      for (const d of a.diagnostics) {
        children.push(el("div", { class: "notice-text", text: `[${d.code}] ${d.message}` }));
      }
      if (a.previewTruncated) {
        children.push(el("div", { class: "notice-text", text: "Preview hasil dipotong di cap vertex; metrik tetap eksak." }));
      }
    }
    replace(convertHost, ...children);
    const geometries = result.assets.flatMap((a) => a.preview);
    const first = result.assets[0]?.metrics;
    convertPreview?.show(geometries, first?.boundsMin ?? null, first?.boundsMax ?? null);
  }

  async function runConvertInspect(): Promise<ConvertInspectResult> {
    const id = selectedId();
    setStatus(`Analisis kompatibilitas ${id} …`);
    lastConvertInspect = await gta5ConvertInspect(id, convertOptions());
    renderConvertInspect(lastConvertInspect);
    setStatus(`Analisis selesai: ${lastConvertInspect.assets.map((a) => a.compat.status).join(", ")}`);
    pushHistory(`inspect ${id} → ${lastConvertInspect.assets.map((a) => a.compat.status).join(",")}`);
    return lastConvertInspect;
  }

  function renderExport(result: ConvertExportResult): void {
    const children: HTMLElement[] = [
      el("div", { class: "notice-text", text: `Ekspor ${result.source} → ${result.folder}` }),
    ];
    let conflicts = 0;
    for (const a of result.assets) {
      children.push(el("div", { class: "notice-text", style: "margin-top:8px",
        text: `Aset ${a.name ?? "(tanpa nama)"} · ${a.compatStatus}` }));
      for (const f of a.files) {
        if (f.status === "conflict") conflicts += 1;
        children.push(el("div", { class: "notice-text mono",
          text: `${f.file_name}: ${f.status}${f.bytes ? ` ${f.bytes.toLocaleString("id-ID")} B` : ""}${f.path ? ` → ${f.path}` : ""}` }));
        for (const d of f.diagnostics) {
          children.push(el("div", { class: "notice-text", text: `[${d.code}] ${d.message}` }));
        }
      }
      const rt = a.roundTrip as Record<string, unknown>;
      children.push(el("div", { class: "notice-text mono",
        text: `round-trip: DFF ${rt.dff_geometries} geo/${rt.dff_vertices} vtx/${rt.dff_triangles} tri · TXD ${rt.txd_textures} tex (${rt.txd_decoded} terdecode) · COL ${rt.col_models} model/${rt.col_faces} face/${rt.col_spheres} sphere/${rt.col_boxes} box` }));
    }
    if (conflicts > 0) {
      children.push(el("button", {
        class: "btn", type: "button",
        text: `Timpa ${conflicts} file konflik (fingerprint terverifikasi)`,
        onclick: () => void runConvertExport(true),
      }));
    }
    replace(convertHost, ...children);
  }

  async function runConvertExport(overwriteConflicts = false): Promise<ConvertExportResult> {
    const id = selectedId();
    const folder = folderInput.value.trim();
    if (!folder) throw new Error("isi folder ekspor dulu");
    const overwrite: ConvertOptions["overwrite"] = overwriteConflicts && lastExport
      ? lastExport.assets.flatMap((a) => a.files)
          .filter((f) => f.status === "conflict")
          .map((f) => ({
            fileName: f.file_name,
            existingSize: f.existing_size,
            existingModifiedMs: f.existing_modified_ms,
          }))
      : [];
    setStatus(`Konversi + ekspor ${id} → ${folder} …`);
    lastExport = await gta5ConvertExport(
      id, folder, basenameInput.value.trim() || null, convertOptions(overwrite));
    renderExport(lastExport);
    const written = lastExport.assets.flatMap((a) => a.files).filter((f) => f.status === "written").length;
    setStatus(`Ekspor selesai: ${written} file tertulis.`);
    pushHistory(`export ${id} → ${folder} (${written} file)`);
    return lastExport;
  }

  async function runBatch(paths: string[]): Promise<BatchResult> {
    const folder = folderInput.value.trim();
    if (!folder) throw new Error("isi folder ekspor dulu");
    if (!paths.length) throw new Error("antrean batch kosong");
    setStatus(`Batch ${paths.length} resource → ${folder} … (Batalkan batch menghentikan item berikutnya)`);
    lastBatch = await gta5ConvertBatch(paths, folder, convertOptions());
    replace(convertHost,
      el("div", { class: "notice-text",
        text: `Batch selesai ${lastBatch.elapsedMs} ms: ${lastBatch.converted} converted, ${lastBatch.failed} failed, ${lastBatch.cancelled} cancelled.` }),
      ...lastBatch.items.map((i) => el("div", { class: "notice-text mono",
        text: `${i.status} · ${i.source} · ${i.compatStatuses.join(",") || "-"} · tertulis ${i.filesWritten}, konflik ${i.filesConflict}, blocked ${i.filesBlocked}` })),
      ...lastBatch.items.flatMap((i) => i.diagnostics.map((d) =>
        el("div", { class: "notice-text", text: `[${d.code}] ${d.message}` }))),
    );
    setStatus(`Batch: ${lastBatch.converted} converted, ${lastBatch.failed} failed, ${lastBatch.cancelled} cancelled.`);
    pushHistory(`batch ${paths.length} → ${lastBatch.converted} ok/${lastBatch.failed} gagal/${lastBatch.cancelled} batal`);
    return lastBatch;
  }

  const convertPanel = el("div", { class: "panel", style: "margin-top:14px" },
    el("div", { class: "panel-head" },
      el("div", { class: "panel-title", text: "Konversi GTA V → GTA SA (Phase 14)" })),
    el("div", { class: "panel-body" },
      el("div", { class: "notice-text",
        text: "Alur: pilih resource → preview sumber di atas → analisis kompatibilitas → opsi → konversi+ekspor → preview hasil + perbandingan hitungan → warning. Ekspor tidak pernah menimpa diam-diam (semantik Phase 8); folder di dalam SERVER_SAMP_CEF ditolak backend." }),
      el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-top:10px" },
        folderInput, basenameInput),
      el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px" },
        el("label", { class: "notice-text" }, "Skala ", scaleInput),
        el("label", { class: "notice-text" }, uvFlipInput, " UV V-flip"),
        el("label", { class: "notice-text" }, dffInput, " DFF"),
        el("label", { class: "notice-text" }, txdInput, " TXD"),
        el("label", { class: "notice-text" }, colInput, " COL"),
        txdFormatSelect, colVersionSelect,
        el("label", { class: "notice-text" }, "Model ID ", modelIdInput),
      ),
      el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-top:10px" },
        el("button", { class: "btn btn--accent", type: "button", text: "Analisis kompatibilitas",
          onclick: () => void runConvertInspect().catch((e) => setStatus(`Analisis gagal: ${e instanceof Error ? e.message : String(e)}`)) }),
        el("button", { class: "btn btn--accent", type: "button", text: "Konversi + ekspor",
          onclick: () => void runConvertExport().catch((e) => setStatus(`Ekspor gagal: ${e instanceof Error ? e.message : String(e)}`)) }),
        el("button", { class: "btn", type: "button", text: "Tambah terpilih ke antrean",
          onclick: () => { try { queue.push(selectedId()); renderQueue(); } catch (e) { setStatus(String(e)); } } }),
        el("button", { class: "btn", type: "button", text: "Tambah semua ke antrean",
          onclick: () => { for (const r of opened?.resources ?? []) queue.push(r.id); renderQueue(); } }),
        el("button", { class: "btn", type: "button", text: "Kosongkan antrean",
          onclick: () => { queue.length = 0; renderQueue(); } }),
        el("button", { class: "btn btn--accent", type: "button", text: "Jalankan batch",
          onclick: () => void runBatch([...queue]).catch((e) => setStatus(`Batch gagal: ${e instanceof Error ? e.message : String(e)}`)) }),
        el("button", { class: "btn", type: "button", text: "Batalkan batch",
          onclick: () => void gta5ConvertCancel().then(() => setStatus("Pembatalan batch diminta; item berjalan menyelesaikan tulis atomiknya.")) }),
        el("button", { class: "btn", type: "button", text: "Ulangi yang gagal",
          onclick: () => {
            const failed = (lastBatch?.items ?? []).filter((i) => i.status === "failed").map((i) => i.source);
            if (!failed.length) { setStatus("Tidak ada item gagal untuk diulang."); return; }
            void runBatch(failed).catch((e) => setStatus(`Retry gagal: ${e instanceof Error ? e.message : String(e)}`));
          } }),
        el("button", { class: "btn", type: "button", text: "Benchmark sintetis",
          onclick: () => void gta5ConvertBenchmark().then((rows) => {
            replace(convertHost,
              el("div", { class: "notice-text", text: "Benchmark sintetis CW-XML parse+convert+export (bukan library nyata):" }),
              ...rows.map((r) => el("div", { class: "notice-text mono",
                text: `${r.resources} resource: total ${r.totalMs.toFixed(1)} ms (${r.resourcesPerSecond.toFixed(0)}/s) · parse ${r.parseMs.toFixed(1)} · convert ${r.convertMs.toFixed(1)} · export ${r.exportMs.toFixed(1)} · ${r.vertices} vtx/${r.triangles} tri · output ${r.outputBytes.toLocaleString("id-ID")} B · IR ~${r.approxIrBytes.toLocaleString("id-ID")} B · gagal ${r.failures}` })));
            pushHistory("benchmark sintetis 1/100/500/1000");
          }).catch((e) => setStatus(`Benchmark gagal: ${e instanceof Error ? e.message : String(e)}`)) }),
      ),
      queueHost,
      convertPreviewHost,
      convertHost,
      historyHost,
    ),
  );


  replace(container,
    el("div", { class: "notice notice--info", style: "margin-bottom:14px" },
      el("div", {},
        el("div", { class: "notice-title", text: "GTA V Asset Browser — terpisah dari GTA SA" }),
        el("div", { class: "notice-text",
          text: "CW-XML (CodeWalker/Sollumz) diparse dalam + preview geometri. Binary RSC7: metadata + nama string saja, geometri tidak dikarang. RPF retail terenkripsi (AES/NG): UNSUPPORTED jujur. Sumber tidak pernah ditulis." }),
      ),
    ),
    el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px" },
      pathInput, openButton),
    el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px" },
      filterInput, kindSelect),
    statusLine,
    el("div", { style: "display:grid;grid-template-columns:minmax(320px,1fr) minmax(360px,1.2fr);gap:14px;align-items:start" },
      el("div", { class: "panel" },
        el("div", { class: "panel-head" }, el("div", { class: "panel-title", text: "Resource" })),
        el("div", { class: "panel-body" }, listHost)),
      el("div", {},
        previewHost,
        el("div", { class: "panel", style: "margin-top:14px" },
          el("div", { class: "panel-head" }, el("div", { class: "panel-title", text: "Inspector" })),
          el("div", { class: "panel-body" }, inspectorHost))),
    ),
    convertPanel,
  );

  preview = new Gta5Preview(previewHost);
  preview.show([], null, null);
  convertPreview = new Gta5Preview(convertPreviewHost);
  convertPreview.show([], null, null);
  renderQueue();

  function setStatus(text: string): void {
    statusLine.textContent = text;
  }


  function renderList(): void {
    if (!opened) {
      replace(listHost, el("div", { class: "empty-state", role: "status" },
        el("div", { class: "empty-title", text: "Belum ada resource dibuka" }),
        el("div", { class: "empty-text", text: "Isi path file/folder GTA V lalu klik Buka." })));
      return;
    }
    const needle = filterInput.value.trim().toLowerCase();
    const kind = kindSelect.value;
    const rows = opened.resources.filter((r) =>
      (!needle || r.relativePath.toLowerCase().includes(needle)) &&
      (!kind || r.kind === kind));
    if (rows.length === 0) {
      replace(listHost, el("div", { class: "empty-state", role: "status" },
        el("div", { class: "empty-title", text: "Tidak ada resource cocok" }),
        el("div", { class: "empty-text", text: `${opened.resources.length} resource terbuka, filter menyembunyikan semua.` })));
      return;
    }
    replace(listHost,
      el("table", { class: "data-table" },
        el("thead", {}, el("tr", {},
          el("th", { text: "Nama" }), el("th", { text: "Tipe" }),
          el("th", { text: "Status" }), el("th", { text: "Isi" }))),
        el("tbody", {}, ...rows.map((r) => el("tr", {
          style: "cursor:pointer",
          title: r.id,
          onclick: () => void inspect(r),
        },
          el("td", { class: "cell-name", text: r.relativePath }),
          el("td", { text: r.kind.toUpperCase() }),
          el("td", { text: r.status }),
          el("td", { text: countsText(r) }),
        ))),
      ),
      graphSummary(),
    );
  }

  function countsText(r: Gta5ResourceSummary): string {
    const c = r.counts;
    const parts: string[] = [];
    if (c.geometries) parts.push(`${c.geometries} geo/${c.vertices} vtx`);
    if (c.materials) parts.push(`${c.materials} mat`);
    if (c.textures) parts.push(`${c.textures} tex`);
    if (c.entities) parts.push(`${c.entities} ent`);
    if (c.archetypes) parts.push(`${c.archetypes} arch`);
    if (c.boundsNodes) parts.push(`${c.boundsNodes} bounds`);
    return parts.join(" · ") || `${r.sizeBytes.toLocaleString("id-ID")} B`;
  }

  function graphSummary(): HTMLElement {
    if (!opened) return el("div", {});
    const g = opened.graph;
    const unresolved = g.edges.filter((e) => !e.resolved).length;
    return el("div", { style: "margin-top:10px" },
      el("div", { class: "notice-text",
        text: `Dependency graph: ${g.nodes.length} node, ${g.edges.length} edge, ${unresolved} unresolved, ${g.diagnostics.length} diagnostic. Edge hanya dari referensi eksplisit file.` }),
      ...g.diagnostics.slice(0, 12).map((d) =>
        el("div", { class: "notice-text", text: `[${d.code}] ${d.message}` })),
    );
  }

  function renderInspector(): void {
    if (!detail) {
      replace(inspectorHost, el("div", { class: "empty-state", role: "status" },
        el("div", { class: "empty-title", text: "Belum ada resource dipilih" }),
        el("div", { class: "empty-text", text: "Klik resource di daftar untuk metadata, diagnostic, provenance, dan preview." })));
      return;
    }
    const s = detail.summary;
    const rows: [string, string][] = [
      ["Nama", s.relativePath],
      ["Tipe", s.kindLabel],
      ["Status", s.status],
      ["Ukuran", `${s.sizeBytes.toLocaleString("id-ID")} byte`],
      ["Provenance", s.archiveEntry ? `${s.provenanceSource} # ${s.archiveEntry}` : s.provenanceSource],
      ["Cache", detail.fromCache ? `hit (v${detail.cacheVersion})` : `parse baru (v${detail.cacheVersion})`],
      ["Fingerprint", detail.fingerprint.slice(0, 64)],
      ["Isi", countsText(s)],
    ];
    const children: HTMLElement[] = [
      el("div", { class: "detail-grid" },
        ...rows.flatMap(([k, v]) => [
          el("div", { class: "detail-row", text: k }),
          el("div", { class: "detail-row mono", text: v }),
        ])),
    ];
    for (const d of drawablesOf(detail)) {
      children.push(el("div", { class: "notice-text", style: "margin-top:8px",
        text: `Drawable ${d.name ?? "(tanpa nama)"} · LOD: ${(d.models ?? []).map((m) => `${m.lod}${m.has_skin ? " (skin)" : ""}`).join(", ") || "-"}` }));
      for (const m of d.materials ?? []) {
        const textures = (m.parameters ?? [])
          .filter((p) => p.texture_name).map((p) => p.texture_name).join(", ");
        children.push(el("div", { class: "notice-text",
          text: `Material ${m.name}${m.shader_file ? ` (${m.shader_file})` : ""}${textures ? ` → tekstur: ${textures}` : ""}` }));
      }
      for (const t of d.embedded_textures ?? []) {
        children.push(el("div", { class: "notice-text",
          text: `Tekstur embedded ${t.name} ${t.width ?? "?"}×${t.height ?? "?"} ${t.format ?? ""}` }));
      }
    }
    if (detail.segment) {
      const seg = detail.segment;
      children.push(el("div", { class: "notice-text", style: "margin-top:8px",
        text: `RSC7 v${seg.header?.version ?? "?"} · inflated ${seg.inflated_bytes?.toLocaleString("id-ID") ?? "?"} byte · page-8192: ${seg.page_multiple_8192 ? "ya" : "tidak"} · ${seg.name_strings.length} nama string. Geometri binary belum dibuktikan — tidak ada model palsu.` }));
      children.push(el("div", { class: "notice-text mono",
        text: seg.name_strings.slice(0, 40).map((n) => n.text).join(", ") }));
    }
    if (detail.archive) {
      children.push(el("div", { class: "notice-text", style: "margin-top:8px",
        text: `RPF: ${detail.archive.entry_count} entry, encryption ${detail.archive.encryption}, status ${detail.archive.status}.` }));
    }
    const diagnostics = [...s.diagnostics, ...(detail.deep?.diagnostics ?? [])];
    for (const d of diagnostics) {
      children.push(el("div", { class: "notice-text", text: `[${d.code}] ${d.message}` }));
    }
    replace(inspectorHost, ...children);
  }

  async function openPath(path: string): Promise<Gta5OpenResult> {
    if (!path) {
      setStatus("Isi path GTA V terlebih dahulu.");
      throw new Error("path kosong");
    }
    setStatus(`Membuka ${path} …`);
    try {
      opened = await gta5OpenPath(path);
      detail = null;
      preview?.show([], null, null);
      setStatus(
        `${opened.rootKind} ${opened.rootPath}: ${opened.resources.length} resource, ` +
        `cache hit ${opened.cacheHits}/miss ${opened.cacheMisses} (v${opened.cacheVersion}). ` +
        opened.diagnostics.map((d) => `[${d.code}] ${d.message}`).join(" "),
      );
      renderList();
      renderInspector();
      return opened;
    } catch (error) {
      opened = null;
      setStatus(`Gagal membuka: ${error instanceof Error ? error.message : String(error)}`);
      renderList();
      throw error;
    }
  }

  async function inspect(summary: Gta5ResourceSummary): Promise<Gta5InspectResult> {
    setStatus(`Inspect ${summary.relativePath} …`);
    detail = await gta5InspectPath(summary.id);
    const geometries: Gta5PreviewGeometry[] = [];
    let boundsMin: number[] | null = null;
    let boundsMax: number[] | null = null;
    for (const d of drawablesOf(detail)) {
      boundsMin = d.bounds?.box_min ?? boundsMin;
      boundsMax = d.bounds?.box_max ?? boundsMax;
      for (const model of d.models ?? []) {
        for (const g of model.geometries) {
          geometries.push({
            positions: g.positions, normals: g.normals,
            colours0: g.colours0, indices: g.indices,
            shaderIndex: g.shader_index,
          });
        }
      }
    }
    const stats = preview?.show(geometries, boundsMin, boundsMax);
    setStatus(
      `${detail.summary.relativePath}: ${detail.summary.status}` +
      (stats && stats.meshes
        ? ` · preview ${stats.meshes} mesh, ${stats.vertices} vertex, ${stats.triangles} segitiga`
        : " · tanpa preview geometri (jujur, lihat diagnostic)"),
    );
    renderInspector();
    return detail;
  }

  filterInput.addEventListener("input", renderList);
  kindSelect.addEventListener("change", renderList);
  pathInput.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Enter") void openPath(pathInput.value.trim());
  });

  renderList();
  renderInspector();

  // Validation/introspection hook (same pattern as Studio/recovery).
  (window as unknown as Record<string, unknown>).__objectExplorerGta5 = {
    openPath: (path: string) => openPath(path),
    inspectFirst: async () => {
      if (!opened?.resources.length) throw new Error("belum ada resource");
      return inspect(opened.resources[0]);
    },
    inspect: (id: string) => {
      const summary = opened?.resources.find((r) => r.id === id);
      if (!summary) throw new Error(`resource tidak ditemukan: ${id}`);
      return inspect(summary);
    },
    convertInspect: () => runConvertInspect(),
    convertExport: (folder: string) => { folderInput.value = folder; return runConvertExport(); },
    convertBatch: (paths: string[], folder: string) => { folderInput.value = folder; return runBatch(paths); },
    convertBenchmark: () => gta5ConvertBenchmark(),
    conversionState: () => ({
      queue: [...queue],
      history: [...history],
      lastInspect: lastConvertInspect ? {
        assets: lastConvertInspect.assets.length,
        statuses: lastConvertInspect.assets.map((a) => a.compat.status),
        metrics: lastConvertInspect.assets.map((a) => a.metrics),
        preview: convertPreview?.stats ?? null,
      } : null,
      lastExport: lastExport ? {
        files: lastExport.assets.flatMap((a) => a.files.map((f) => ({ name: f.file_name, status: f.status }))),
      } : null,
      lastBatch: lastBatch ? {
        converted: lastBatch.converted, failed: lastBatch.failed, cancelled: lastBatch.cancelled,
      } : null,
    }),
    state: () => ({
      opened: opened ? {
        rootKind: opened.rootKind,
        resources: opened.resources.length,
        graphNodes: opened.graph.nodes.length,
        graphEdges: opened.graph.edges.length,
      } : null,
      detail: detail ? {
        name: detail.summary.relativePath,
        status: detail.summary.status,
        hasDeep: Boolean(detail.deep),
        hasSegment: Boolean(detail.segment),
        preview: preview?.stats ?? null,
      } : null,
    }),
  };
}
