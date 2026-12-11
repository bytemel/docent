import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, MapLayerMouseEvent, MapLayerTouchEvent, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import type { Landmark, LngLat, Segment } from "@/lib/types";
import { MODES } from "@/lib/modes";
import { bbox, cumulative, nearestOnLine, pointAt, simplify } from "@/lib/geo";
import { NAIROBI, ensureMapWorker, mapStyleUrl, prefersReducedMotion } from "@/lib/map";
import { t } from "@/strings/editor";
import { waypoints } from "./ops";
import type { Padding, Pending, RouteHit, Tool, ViaRef } from "./types";

export interface MapHandlers {
  onTap(p: LngLat, hit: RouteHit | null): void;
  onMoveWaypoint(index: number, p: LngLat): void;
  onMovePending(which: "start" | "end", p: LngLat): void;
  onMoveVia(segId: string, i: number, p: LngLat): void;
  onSelectVia(v: ViaRef): void;
  onLineDrag(index: number, p: LngLat): void;
  onDrawn(segId: string, line: LngLat[]): void;
  onStyleState?(loading: boolean): void;
  onPickOption?(segId: string, optId: string): void;
}

export interface AltLine {
  segId: string;
  optId: string;
  color: string;
  geometry: LngLat[];
  tag: string;
}

export interface MapView {
  segments: Segment[];
  pending: Pending;
  landmarks: Landmark[];
  draftLandmark: LngLat | null;
  tool: Tool;
  selectedVia: ViaRef | null;
  alts: AltLine[];
}

type MarkerKind = "a" | "b" | "stop" | "via" | "draft" | "tag";

interface Desired {
  key: string;
  kind: MarkerKind;
  pos: LngLat;
  label: string;
  selected?: boolean;
  onEnd?: (p: LngLat) => void;
  onClick?: () => void;
}

interface Rec {
  marker: maplibregl.Marker;
  kind: MarkerKind;
  want: Desired;
}

const SRC_ROUTE = "dc-route";
const SRC_LM = "dc-landmarks";
const SRC_DRAW = "dc-draw";
const SRC_ALT = "dc-alts";
const ALT_HIT = "dc-alt-hit";
const HIT = "dc-route-hit";
const LONG_PRESS_MS = 350;

ensureMapWorker(maplibregl);

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function cssVar(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

const VISUAL: Record<MarkerKind, string> = {
  a: "grid size-8 place-items-center rounded-full border-2 border-surface bg-ink text-sm font-bold text-bg shadow-float",
  b: "grid size-8 place-items-center rounded-full border-2 border-surface bg-accent text-sm font-bold text-accent-ink shadow-float",
  stop: "size-5 rounded-full border-[5px] border-ink bg-surface shadow-float",
  via: "size-4 rounded-full border-2 border-ink bg-white shadow-float",
  draft: "size-5 rounded-full border-[3px] border-surface bg-accent shadow-float",
  tag: "pointer-events-none whitespace-nowrap rounded-[0.625rem] border border-line bg-surface px-2 py-1.5 text-[0.8125rem] font-bold leading-none text-ink shadow-float",
};

export class MapController {
  map: maplibregl.Map;
  private view: MapView;
  private handlers: MapHandlers;
  private ready = false;
  private markers = new Map<string, Rec>();
  private dragging: string | null = null;
  private justDragged: string | null = null;
  private ghost: maplibregl.Marker | null = null;
  private lineDrag: { index: number; x: number; y: number; moved: boolean; touch: boolean } | null = null;
  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private drawSeg: string | null = null;
  private drawPts: LngLat[] | null = null;
  private drawPointer: number | null = null;
  private mq: MediaQueryList | null = null;
  private removed = false;
  private base: Padding = { top: 0, right: 0, bottom: 0, left: 0 };
  private obscured: Padding = { top: 64, right: 0, bottom: 0, left: 0 };

  constructor(container: HTMLElement, view: MapView, handlers: MapHandlers) {
    this.view = view;
    this.handlers = handlers;
    this.map = new maplibregl.Map({
      container,
      style: mapStyleUrl(),
      center: NAIROBI,
      zoom: 12,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.getCanvas().setAttribute("aria-label", t.mapLabel);
    this.map.on("style.load", this.onStyleLoad);
    this.map.on("click", this.onClick);
    this.map.on("mousedown", HIT, this.onLineMouseDown);
    this.map.on("mouseenter", HIT, this.onLineEnter);
    this.map.on("mouseleave", HIT, this.onLineLeave);
    this.map.on("touchstart", HIT, this.onLineTouchStart);
    this.map.on("touchmove", this.onTouchMove);
    this.map.on("touchend", this.onTouchEnd);
    this.map.on("touchcancel", this.onTouchCancel);
    this.map.on("mousemove", this.onMouseMove);
    this.map.on("moveend", () => {
      if (this.view.alts.length) this.syncMarkers();
    });
    if (typeof window !== "undefined") {
      this.mq = window.matchMedia("(prefers-color-scheme: dark)");
      this.mq.addEventListener("change", this.onScheme);
    }
  }

  destroy() {
    this.removed = true;
    this.stopDraw();
    this.cancelPress();
    this.mq?.removeEventListener("change", this.onScheme);
    window.removeEventListener("mouseup", this.onMouseUp);
    for (const r of this.markers.values()) r.marker.remove();
    this.markers.clear();
    this.map.remove();
  }

  setHandlers(h: MapHandlers) {
    this.handlers = h;
  }

  setView(view: MapView) {
    const prevTool = this.view.tool;
    this.view = view;
    if (prevTool !== view.tool) this.applyTool(prevTool);
    this.render();
  }

  getCenter(): LngLat {
    const c = this.map.getCenter();
    return [c.lng, c.lat];
  }

  setBase(p: Padding) {
    this.base = p;
    this.map.setPadding(p);
  }

  private extra(p: Padding): Padding {
    return {
      top: Math.max(0, p.top - this.base.top),
      right: Math.max(0, p.right - this.base.right),
      bottom: Math.max(0, p.bottom - this.base.bottom),
      left: Math.max(0, p.left - this.base.left),
    };
  }

  fit(padding: Padding, instant = false, extra: LngLat[] = []) {
    const coords: LngLat[] = [...extra];
    for (const s of this.view.segments) coords.push(...(s.geometry.length ? s.geometry : [[s.from.lng, s.from.lat] as LngLat]));
    if (!this.view.segments.length) {
      const { start, end } = this.view.pending;
      if (start) coords.push([start.lng, start.lat]);
      if (end) coords.push([end.lng, end.lat]);
    }
    if (!coords.length) return;
    this.map.setPadding(this.base);
    const duration = instant || prefersReducedMotion() ? 0 : 600;
    const [minX, minY, maxX, maxY] = bbox(coords);
    const w = this.map.getContainer().clientWidth;
    const h = this.map.getContainer().clientHeight;
    const b = this.base;
    const e = this.extra(padding);
    const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
    const pad = {
      top: clamp(e.top, (h - b.top - b.bottom) / 2 - 20),
      bottom: clamp(e.bottom, (h - b.top - b.bottom) / 2 - 20),
      left: clamp(e.left, (w - b.left - b.right) / 2 - 20),
      right: clamp(e.right, (w - b.left - b.right) / 2 - 20),
    };
    if (coords.length === 1 || (maxX - minX < 1e-5 && maxY - minY < 1e-5)) {
      this.map.easeTo({
        center: coords[0],
        zoom: Math.max(this.map.getZoom(), 15),
        offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
        duration,
      });
      return;
    }
    this.map.fitBounds(
      [
        [minX, minY],
        [maxX, maxY],
      ],
      { padding: pad, maxZoom: 16.5, duration },
    );
  }

  flyTo(p: LngLat, padding: Padding) {
    this.map.setPadding(this.base);
    const e = this.extra(padding);
    this.map.easeTo({
      center: p,
      zoom: Math.max(this.map.getZoom(), 16),
      offset: [(e.left - e.right) / 2, (e.top - e.bottom) / 2],
      duration: prefersReducedMotion() ? 0 : 600,
    });
  }

  snapshot(padding: Padding): Promise<string | null> {
    const coords = this.view.segments.flatMap((s) => s.geometry);
    if (coords.length < 2) return Promise.resolve(null);
    return new Promise((resolve) => {
      let shot = false;
      const shoot = () => {
        if (shot || this.removed) return;
        shot = true;
        clearTimeout(timer);
        this.map.once("render", () => {
          try {
            resolve(this.crop(coords));
          } catch {
            resolve(null);
          }
        });
        this.map.triggerRepaint();
      };
      const timer = setTimeout(shoot, 4000);
      this.fit(padding, true);
      this.map.once("idle", shoot);
    });
  }

  private crop(coords: LngLat[]): string | null {
    const canvas = this.map.getCanvas();
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (!cw || !ch) return null;
    const ratio = canvas.width / cw;
    const pts = coords.map((c) => this.map.project(c));
    let x0 = Math.min(...pts.map((p) => p.x));
    let x1 = Math.max(...pts.map((p) => p.x));
    let y0 = Math.min(...pts.map((p) => p.y));
    let y1 = Math.max(...pts.map((p) => p.y));
    const m = 40;
    x0 -= m;
    x1 += m;
    y0 -= m;
    y1 += m;
    const aspect = 16 / 10;
    let w = x1 - x0;
    let h = y1 - y0;
    if (w / h < aspect) {
      const nw = h * aspect;
      x0 -= (nw - w) / 2;
      w = nw;
    } else {
      const nh = w / aspect;
      y0 -= (nh - h) / 2;
      h = nh;
    }
    if (w > cw) {
      w = cw;
      h = w / aspect;
    }
    if (h > ch) {
      h = ch;
      w = h * aspect;
    }
    x0 = Math.max(0, Math.min(cw - w, x0));
    y0 = Math.max(0, Math.min(ch - h, y0));
    const W = 800;
    const H = 500;
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, x0 * ratio, y0 * ratio, w * ratio, h * ratio, 0, 0, W, H);
    const k = W / w;
    const ink = cssVar("--ink", "#101214");
    const surface = cssVar("--surface", "#ffffff");
    const accent = cssVar("--accent", "#ffc61a");
    const accentInk = cssVar("--accent-ink", "#101214");
    const bg = cssVar("--bg", "#f3f4f1");
    const dot = (c: LngLat, fill: string, text: string, textColor: string, r: number) => {
      const p = this.map.project(c);
      const x = (p.x - x0) * k;
      const y = (p.y - y0) * k;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = surface;
      ctx.stroke();
      if (text) {
        ctx.fillStyle = textColor;
        ctx.font = `bold ${Math.round(r * 1.05)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x, y + 1);
      }
    };
    const wps = waypoints(this.view.segments);
    wps.slice(1, -1).forEach((w2) => dot([w2.lng, w2.lat], surface, "", ink, 11));
    wps.slice(1, -1).forEach((w2) => {
      const p = this.map.project([w2.lng, w2.lat]);
      ctx.beginPath();
      ctx.arc((p.x - x0) * k, (p.y - y0) * k, 8, 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = ink;
      ctx.stroke();
    });
    const a = wps[0];
    const b = wps[wps.length - 1];
    if (a) dot([a.lng, a.lat], ink, "A", bg, 24);
    if (b) dot([b.lng, b.lat], accent, "B", accentInk, 24);
    return out.toDataURL("image/jpeg", 0.86);
  }

  private onScheme = () => {
    if (this.removed) return;
    this.ready = false;
    this.handlers.onStyleState?.(true);
    this.map.setStyle(mapStyleUrl(this.mq?.matches ?? false), { diff: false });
  };

  private onStyleLoad = () => {
    if (this.removed) return;
    const casing = cssVar("--surface", "#ffffff");
    const ink = cssVar("--ink", "#18181b");
    const accent = cssVar("--accent", "#c2410c");
    const m = this.map;
    if (!m.getSource(SRC_ROUTE)) m.addSource(SRC_ROUTE, { type: "geojson", data: EMPTY });
    if (!m.getSource(SRC_LM)) m.addSource(SRC_LM, { type: "geojson", data: EMPTY });
    if (!m.getSource(SRC_DRAW)) m.addSource(SRC_DRAW, { type: "geojson", data: EMPTY });
    if (!m.getSource(SRC_ALT)) m.addSource(SRC_ALT, { type: "geojson", data: EMPTY });
    const round = { "line-cap": "round", "line-join": "round" } as const;
    if (!m.getLayer("dc-route-casing"))
      m.addLayer({
        id: "dc-route-casing",
        type: "line",
        source: SRC_ROUTE,
        layout: round,
        paint: { "line-color": casing, "line-width": 10, "line-opacity": 0.95 },
      });
    if (!m.getLayer("dc-alt-line"))
      m.addLayer(
        {
          id: "dc-alt-line",
          type: "line",
          source: SRC_ALT,
          layout: round,
          paint: { "line-color": ["get", "color"], "line-width": 5, "line-opacity": 0.5 },
        },
        "dc-route-casing",
      );
    if (!m.getLayer(ALT_HIT))
      m.addLayer(
        {
          id: ALT_HIT,
          type: "line",
          source: SRC_ALT,
          layout: round,
          paint: { "line-color": ink, "line-width": 26, "line-opacity": 0.01 },
        },
        "dc-route-casing",
      );
    if (!m.getLayer("dc-route-solid"))
      m.addLayer({
        id: "dc-route-solid",
        type: "line",
        source: SRC_ROUTE,
        filter: ["==", ["get", "dashed"], false],
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": 5 },
      });
    if (!m.getLayer("dc-route-dashed"))
      m.addLayer({
        id: "dc-route-dashed",
        type: "line",
        source: SRC_ROUTE,
        filter: ["==", ["get", "dashed"], true],
        layout: { "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 5, "line-dasharray": [1.6, 1.2] },
      });
    if (!m.getLayer(HIT))
      m.addLayer({
        id: HIT,
        type: "line",
        source: SRC_ROUTE,
        layout: round,
        paint: { "line-color": ink, "line-width": 28, "line-opacity": 0.01 },
      });
    if (!m.getLayer("dc-draw"))
      m.addLayer({
        id: "dc-draw",
        type: "line",
        source: SRC_DRAW,
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": 5, "line-opacity": 0.9 },
      });
    if (!m.getLayer("dc-landmarks"))
      m.addLayer({
        id: "dc-landmarks",
        type: "circle",
        source: SRC_LM,
        paint: {
          "circle-radius": ["case", ["==", ["get", "host"], true], 7, 5.5],
          "circle-color": ["case", ["==", ["get", "host"], true], accent, ink],
          "circle-stroke-color": casing,
          "circle-stroke-width": 2,
        },
      });
    this.ready = true;
    this.handlers.onStyleState?.(false);
    this.render();
  };

  private render() {
    if (this.removed) return;
    this.syncMarkers();
    if (!this.ready) return;
    const route: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.view.segments
        .map((s, i) => ({ s, i }))
        .filter(({ s }) => s.geometry.length >= 2)
        .map(({ s, i }) => ({
          type: "Feature",
          properties: { i, color: MODES[s.mode].color, dashed: MODES[s.mode].dashed },
          geometry: { type: "LineString", coordinates: s.geometry },
        })),
    };
    (this.map.getSource(SRC_ROUTE) as GeoJSONSource | undefined)?.setData(route);
    const alts: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.view.alts.map((a) => ({
        type: "Feature",
        properties: { segId: a.segId, optId: a.optId, color: a.color },
        geometry: { type: "LineString", coordinates: a.geometry },
      })),
    };
    (this.map.getSource(SRC_ALT) as GeoJSONSource | undefined)?.setData(alts);
    const lms: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: this.view.landmarks
        .filter((l) => !l.hidden && (!this.view.alts.length || l.source === "host"))
        .map((l) => ({
          type: "Feature",
          properties: { id: l.id, host: l.source === "host" },
          geometry: { type: "Point", coordinates: [l.lng, l.lat] },
        })),
    };
    (this.map.getSource(SRC_LM) as GeoJSONSource | undefined)?.setData(lms);
    this.renderDraw();
  }

  private renderDraw() {
    if (!this.ready) return;
    const src = this.map.getSource(SRC_DRAW) as GeoJSONSource | undefined;
    const seg = this.drawSeg ? this.view.segments.find((s) => s.id === this.drawSeg) : null;
    if (!src) return;
    if (!seg || !this.drawPts || this.drawPts.length < 1) {
      src.setData(EMPTY);
      return;
    }
    src.setData({
      type: "Feature",
      properties: { color: MODES[seg.mode].color },
      geometry: { type: "LineString", coordinates: [[seg.from.lng, seg.from.lat], ...this.drawPts] },
    });
  }

  private desired(): Desired[] {
    const v = this.view;
    const out: Desired[] = [];
    if (v.segments.length) {
      const wps = waypoints(v.segments);
      const last = wps.length - 1;
      wps.forEach((w, i) => {
        const kind: MarkerKind = i === 0 ? "a" : i === last ? "b" : "stop";
        out.push({
          key: `wp:${i}`,
          kind,
          pos: [w.lng, w.lat],
          label: kind === "a" ? t.markerStart : kind === "b" ? t.markerEnd : t.markerStop,
          onEnd: (p) => this.handlers.onMoveWaypoint(i, p),
        });
      });
      for (const s of v.segments) {
        if (s.drawn) continue;
        s.vias.forEach((p, i) =>
          out.push({
            key: `via:${s.id}:${i}`,
            kind: "via",
            pos: p,
            label: t.markerVia,
            selected: v.selectedVia?.segId === s.id && v.selectedVia.i === i,
            onEnd: (q) => this.handlers.onMoveVia(s.id, i, q),
            onClick: () => this.handlers.onSelectVia({ segId: s.id, i }),
          }),
        );
      }
    } else {
      const { start, end } = v.pending;
      if (start)
        out.push({
          key: "p:start",
          kind: "a",
          pos: [start.lng, start.lat],
          label: t.markerStart,
          onEnd: (p) => this.handlers.onMovePending("start", p),
        });
      if (end)
        out.push({
          key: "p:end",
          kind: "b",
          pos: [end.lng, end.lat],
          label: t.markerEnd,
          onEnd: (p) => this.handlers.onMovePending("end", p),
        });
    }
    for (const a of v.alts) {
      const pos = this.tagSpot(a);
      if (!pos) continue;
      out.push({
        key: `alt:${a.segId}:${a.optId}`,
        kind: "tag",
        pos,
        label: a.tag,
        onClick: () => this.handlers.onPickOption?.(a.segId, a.optId),
      });
    }
    if (v.draftLandmark) out.push({ key: "lm:draft", kind: "draft", pos: v.draftLandmark, label: t.hintLandmark });
    return out;
  }

  setObscured(p: Padding) {
    this.obscured = p;
    if (this.view.alts.length) this.syncMarkers();
  }

  private tagSpot(a: AltLine): LngLat | null {
    const main = this.view.segments.find((sg) => sg.id === a.segId)?.geometry ?? [];
    if (a.geometry.length < 2) return null;
    const c = this.map.getContainer();
    const o = this.obscured;
    const x0 = o.left + 24;
    const x1 = c.clientWidth - o.right - 24;
    const y0 = o.top + 16;
    const y1 = c.clientHeight - o.bottom - 20;
    const cum = cumulative(a.geometry);
    const total = cum[cum.length - 1] ?? 0;
    const mainCum = cumulative(main);
    let best: LngLat | null = null;
    let far = -1;
    for (let f = 0.1; f <= 0.901; f += 0.04) {
      const p = pointAt(a.geometry, cum, total * f).pos;
      const q = this.map.project(p);
      if (q.x < x0 || q.x > x1 || q.y < y0 || q.y > y1) continue;
      const d = main.length >= 2 ? nearestOnLine(p, main, mainCum).d : 0;
      if (d > far + 5) {
        far = d;
        best = p;
      }
    }
    return best;
  }

  private makeElement(want: Desired): HTMLElement {
    if (want.kind === "tag") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "grid min-h-11 min-w-11 cursor-pointer place-items-center px-1";
      const inner = document.createElement("span");
      inner.className = VISUAL.tag;
      inner.textContent = want.label;
      b.appendChild(inner);
      return b;
    }
    const el = document.createElement("div");
    el.className = "grid size-11 cursor-grab place-items-center";
    const inner = document.createElement("div");
    inner.className = VISUAL[want.kind];
    if (want.kind === "a") inner.textContent = "A";
    if (want.kind === "b") inner.textContent = "B";
    el.appendChild(inner);
    return el;
  }

  private syncMarkers() {
    const wants = this.desired();
    const seen = new Set<string>();
    const drawing = this.view.tool.kind === "draw";
    for (const want of wants) {
      seen.add(want.key);
      let rec = this.markers.get(want.key);
      if (rec && rec.kind !== want.kind) {
        rec.marker.remove();
        this.markers.delete(want.key);
        rec = undefined;
      }
      if (!rec) {
        const el = this.makeElement(want);
        const marker = new maplibregl.Marker({ element: el, draggable: !!want.onEnd, anchor: "center" })
          .setLngLat(want.pos)
          .addTo(this.map);
        const r: Rec = { marker, kind: want.kind, want };
        marker.on("dragstart", () => {
          this.dragging = want.key;
        });
        marker.on("dragend", () => {
          this.dragging = null;
          this.justDragged = want.key;
          setTimeout(() => {
            if (this.justDragged === want.key) this.justDragged = null;
          }, 50);
          const ll = marker.getLngLat();
          r.want.onEnd?.([ll.lng, ll.lat]);
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.justDragged === want.key) return;
          r.want.onClick?.();
        });
        this.markers.set(want.key, r);
        rec = r;
      }
      rec.want = want;
      const el = rec.marker.getElement();
      el.setAttribute("aria-label", want.label);
      if (want.kind === "tag" && el.firstElementChild && el.firstElementChild.textContent !== want.label) {
        el.firstElementChild.textContent = want.label;
      }
      el.setAttribute("title", want.label);
      el.style.pointerEvents = drawing ? "none" : "";
      const inner = el.firstElementChild as HTMLElement | null;
      if (inner && want.kind !== "tag") inner.style.outline = want.selected ? "3px solid var(--accent)" : "";
      if (this.dragging !== want.key) {
        const cur = rec.marker.getLngLat();
        if (cur.lng !== want.pos[0] || cur.lat !== want.pos[1]) rec.marker.setLngLat(want.pos);
      }
    }
    for (const [key, rec] of this.markers) {
      if (!seen.has(key)) {
        rec.marker.remove();
        this.markers.delete(key);
      }
    }
  }

  private hitTest(p: LngLat, onlySeg?: string): RouteHit | null {
    const click = this.map.project(p);
    let best: RouteHit | null = null;
    this.view.segments.forEach((s, index) => {
      if (onlySeg && s.id !== onlySeg) return;
      if (s.geometry.length < 2) return;
      const cum = cumulative(s.geometry);
      const { atM } = nearestOnLine(p, s.geometry, cum);
      const pos = pointAt(s.geometry, cum, atM).pos;
      const q = this.map.project(pos);
      const px = Math.hypot(q.x - click.x, q.y - click.y);
      if (!best || px < best.px) best = { index, pos, px };
    });
    return best;
  }

  private onClick = (e: MapMouseEvent) => {
    const target = e.originalEvent?.target as HTMLElement | null;
    if (target?.closest?.(".maplibregl-marker")) return;
    if (this.view.tool.kind === "draw" || this.lineDrag) return;
    const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
    const tool = this.view.tool;
    if (tool.kind === "none" && this.ready && this.view.alts.length) {
      const onMain = this.map.queryRenderedFeatures(e.point, { layers: [HIT] }).length > 0;
      const alt = onMain ? undefined : this.map.queryRenderedFeatures(e.point, { layers: [ALT_HIT] })[0];
      const segId = alt?.properties?.segId;
      const optId = alt?.properties?.optId;
      if (typeof segId === "string" && typeof optId === "string") {
        this.handlers.onPickOption?.(segId, optId);
        return;
      }
    }
    const hit = this.hitTest(p, tool.kind === "split" ? tool.segId : undefined);
    this.handlers.onTap(p, hit);
  };

  private onLineEnter = () => {
    if (this.view.tool.kind === "none") this.map.getCanvas().style.cursor = "grab";
  };

  private onLineLeave = () => {
    if (this.view.tool.kind === "none" && !this.lineDrag) this.map.getCanvas().style.cursor = "";
  };

  private featureIndex(e: MapLayerMouseEvent | MapLayerTouchEvent): number | null {
    const i = e.features?.[0]?.properties?.i;
    return typeof i === "number" ? i : null;
  }

  private onLineMouseDown = (e: MapLayerMouseEvent) => {
    if (this.view.tool.kind !== "none" || e.originalEvent.button !== 0) return;
    const index = this.featureIndex(e);
    if (index === null) return;
    e.preventDefault();
    this.lineDrag = { index, x: e.point.x, y: e.point.y, moved: false, touch: false };
    window.addEventListener("mouseup", this.onMouseUp, { once: true });
  };

  private onMouseMove = (e: MapMouseEvent) => {
    const d = this.lineDrag;
    if (!d || d.touch) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < 4) return;
    d.moved = true;
    this.map.getCanvas().style.cursor = "grabbing";
    this.showGhost([e.lngLat.lng, e.lngLat.lat]);
  };

  private onMouseUp = () => {
    const d = this.lineDrag;
    this.lineDrag = null;
    this.map.getCanvas().style.cursor = "";
    const g = this.hideGhost();
    if (d && d.moved && g) this.handlers.onLineDrag(d.index, g);
  };

  private onLineTouchStart = (e: MapLayerTouchEvent) => {
    if (this.view.tool.kind !== "none" || e.points.length !== 1) return;
    const index = this.featureIndex(e);
    if (index === null) return;
    this.cancelPress();
    const start = { x: e.point.x, y: e.point.y };
    const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
    this.lineDrag = { index, x: start.x, y: start.y, moved: false, touch: true };
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      if (!this.lineDrag) return;
      this.lineDrag.moved = true;
      this.map.dragPan.disable();
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(15);
      this.showGhost(at);
    }, LONG_PRESS_MS);
  };

  private onTouchMove = (e: MapTouchEvent) => {
    const d = this.lineDrag;
    if (!d || !d.touch) return;
    if (!d.moved) {
      if (Math.hypot(e.point.x - d.x, e.point.y - d.y) > 10 || e.points.length > 1) {
        this.cancelPress();
        this.lineDrag = null;
      }
      return;
    }
    e.preventDefault();
    this.showGhost([e.lngLat.lng, e.lngLat.lat]);
  };

  private onTouchEnd = () => {
    const d = this.lineDrag;
    if (!d || !d.touch) return;
    this.cancelPress();
    this.lineDrag = null;
    const g = this.hideGhost();
    if (d.moved) {
      this.map.dragPan.enable();
      if (g) this.handlers.onLineDrag(d.index, g);
    }
  };

  private onTouchCancel = () => {
    const d = this.lineDrag;
    if (!d || !d.touch) return;
    this.cancelPress();
    this.lineDrag = null;
    this.hideGhost();
    if (d.moved) this.map.dragPan.enable();
  };

  private cancelPress() {
    if (this.pressTimer) clearTimeout(this.pressTimer);
    this.pressTimer = null;
  }

  private showGhost(p: LngLat) {
    if (!this.ghost) {
      const el = document.createElement("div");
      el.className = VISUAL.via;
      el.style.pointerEvents = "none";
      this.ghost = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat(p).addTo(this.map);
    } else this.ghost.setLngLat(p);
  }

  private hideGhost(): LngLat | null {
    if (!this.ghost) return null;
    const ll = this.ghost.getLngLat();
    this.ghost.remove();
    this.ghost = null;
    return [ll.lng, ll.lat];
  }

  private applyTool(prev: Tool) {
    const tool = this.view.tool;
    if (prev.kind === "draw") this.stopDraw();
    if (tool.kind === "draw") this.startDraw(tool.segId);
    const canvas = this.map.getCanvas();
    canvas.style.cursor = tool.kind === "none" ? "" : "crosshair";
  }

  private startDraw(segId: string) {
    this.drawSeg = segId;
    this.drawPts = null;
    this.map.dragPan.disable();
    this.map.touchZoomRotate.disable();
    this.map.doubleClickZoom.disable();
    this.map.boxZoom.disable();
    const c = this.map.getCanvasContainer();
    c.style.touchAction = "none";
    c.addEventListener("pointerdown", this.onDrawDown);
    c.addEventListener("pointermove", this.onDrawMove);
    c.addEventListener("pointerup", this.onDrawUp);
    c.addEventListener("pointercancel", this.onDrawCancel);
  }

  private stopDraw() {
    if (this.drawSeg === null) return;
    this.drawSeg = null;
    this.drawPts = null;
    this.drawPointer = null;
    if (this.removed) return;
    const c = this.map.getCanvasContainer();
    c.style.touchAction = "";
    c.removeEventListener("pointerdown", this.onDrawDown);
    c.removeEventListener("pointermove", this.onDrawMove);
    c.removeEventListener("pointerup", this.onDrawUp);
    c.removeEventListener("pointercancel", this.onDrawCancel);
    this.map.dragPan.enable();
    this.map.touchZoomRotate.enable();
    this.map.touchZoomRotate.disableRotation();
    this.map.doubleClickZoom.enable();
    this.map.boxZoom.enable();
    this.renderDraw();
  }

  private toLngLat(e: PointerEvent): LngLat {
    const rect = this.map.getCanvasContainer().getBoundingClientRect();
    const ll = this.map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
    return [ll.lng, ll.lat];
  }

  private onDrawDown = (e: PointerEvent) => {
    if (!e.isPrimary || this.drawPointer !== null) return;
    e.preventDefault();
    this.drawPointer = e.pointerId;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      return;
    }
    this.drawPts = [this.toLngLat(e)];
    this.renderDraw();
  };

  private onDrawMove = (e: PointerEvent) => {
    if (e.pointerId !== this.drawPointer || !this.drawPts) return;
    e.preventDefault();
    const p = this.toLngLat(e);
    const last = this.drawPts[this.drawPts.length - 1];
    const a = this.map.project(last);
    const b = this.map.project(p);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 3) return;
    this.drawPts.push(p);
    this.renderDraw();
  };

  private onDrawUp = (e: PointerEvent) => {
    if (e.pointerId !== this.drawPointer) return;
    const pts = this.drawPts ?? [];
    const segId = this.drawSeg;
    this.drawPointer = null;
    this.drawPts = null;
    this.renderDraw();
    if (segId && pts.length >= 2) this.handlers.onDrawn(segId, simplify(pts, 3));
  };

  private onDrawCancel = () => {
    this.drawPointer = null;
    this.drawPts = null;
    this.renderDraw();
  };
}
