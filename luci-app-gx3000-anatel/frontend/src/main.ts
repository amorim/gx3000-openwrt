import './anatel.css';
import * as maplibregl from 'maplibre-gl';
import {
  AnatelSuggestion,
  clearLocalAnatelDb,
  ClientPinCache,
  estimateLocalServingTowers,
  getLocalSitesByIds,
  loadLocalAnatelState,
  LocalAnatelMeta,
  ServingRfObservation,
  syncAnatelLocally,
  SyncProgress,
} from './anatelClientStore';
import {
  abbreviateCount,
  ALL_PIN_COLORS,
  AnatelSiteRecord,
  buildCircleGeoJson,
  buildFocusedSectorsGeoJson,
  clusterColor,
  clusterRadius,
  dotRadiusForZoom,
  entityColorHex,
  formatBandTag,
  formatBw,
  formatCarriersSummary,
  MapStyleMode,
  pinImageId,
  renderCompositePinImageData,
  resolveMapStyle,
  SEI_ACCENT_HEX,
  siteDisplayId,
} from './anatelMapUtils';

maplibregl.setWorkerUrl('/luci-static/resources/gx3000-anatel/maplibre-gl-worker.js');

export interface AnatelBridge {
  getSessionId: () => string;
  getConnStatus: () => Promise<any>;
  anatelAcquire: () => Promise<any>;
  anatelHeartbeat: () => Promise<any>;
  anatelRelease: () => Promise<any>;
  forceTa: () => Promise<any>;
  getPrefs: () => Promise<{ lat?: number | null; lon?: number | null }>;
  setLocation: (lat: string, lon: string) => Promise<any>;
  diagUrl: string;
  connUrl: string;
}

const BRAZIL_UFS = [
  'ALL', 'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS',
  'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
];
const OPERATORS = ['', 'VIVO', 'CLARO', 'TIM', 'ALGAR', 'BRISANET', 'UNIFIQUE', 'OI', 'SERCOMTEL', 'LIGGA', 'IEZ'];
const TECHS = ['', 'NR', 'LTE', 'WCDMA', 'GSM'];
const TECH_PRIORITY = ['NR', 'LTE', 'WCDMA', 'GSM', 'CDMA'];

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const SRC_SITES = 'anatel-sites';
const SRC_SECTORS = 'anatel-sectors';
const SRC_TA_RING = 'anatel-ta-ring';
const SRC_EST_LINK = 'anatel-est-link';
const SRC_USER_LOC = 'anatel-user-loc';
const SRC_SELECTED = 'anatel-selected';
const CLUSTER_BELOW_ZOOM = 12.0;
const ICON_MIN_RADIUS = 6.2;
const ANIM_DURATION_MS = 230;
const MAX_ANIM_NODES = 450;

interface RenderNode {
  lat: number;
  lon: number;
  radius: number;
  color: string;
  stroke: string;
  opacity: number;
  id?: number;
  label?: string;
  img?: string;
  iconScale?: number;
}

function buildNodesFc(nodes: RenderNode[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: nodes.map((n) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
      properties: {
        c: n.color,
        sc: n.stroke,
        r: n.radius,
        o: n.opacity,
        ...(n.id != null ? { id: n.id } : {}),
        ...(n.label != null ? { t: n.label } : {}),
        ...(n.img != null ? { img: n.img, is: n.iconScale ?? 0.85 } : {}),
      },
    })),
  };
}

function nearestNode(target: RenderNode, prev: RenderNode[], maxD2: number): RenderNode {
  let best: RenderNode | null = null;
  let bestD2 = Infinity;
  for (let i = 0; i < prev.length; i++) {
    const p = prev[i];
    const dLat = p.lat - target.lat;
    const dLon = p.lon - target.lon;
    const d2 = dLat * dLat + dLon * dLon;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = p;
    }
  }
  return best && bestD2 <= maxD2 ? best : target;
}

const LS_AUTO_DIAG = 'gx3000_anatel_auto_diag';
const LS_AUTO_EST = 'gx3000_anatel_auto_est';

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key);
    if (v === null) return fallback;
    return v === '1' || v === 'true';
  } catch {
    return fallback;
  }
}

function writeBool(key: string, val: boolean): void {
  try {
    window.localStorage.setItem(key, val ? '1' : '0');
  } catch {
    // ignore
  }
}

function detectDarkMode(): boolean {
  try {
    const pref = window.localStorage.getItem('ef_gx3000_theme');
    if (pref === 'dark') return true;
    if (pref === 'light') return false;
  } catch {
    // ignore
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? true;
}

function defaultTechForSite(site: AnatelSiteRecord): string | null {
  const techs = site.techs || [];
  if (!techs.length) return null;
  for (const p of TECH_PRIORITY) {
    if (techs.some((t) => t.tech === p)) return p;
  }
  return techs[0].tech;
}

function nrArfcnToMhz(arfcn: number): number | null {
  if (!Number.isFinite(arfcn) || arfcn <= 0) return null;
  if (arfcn < 600000) return Math.round(arfcn * 0.005 * 100) / 100;
  if (arfcn < 2016667) return Math.round((3000 + (arfcn - 600000) * 0.015) * 100) / 100;
  return Math.round((24250.08 + (arfcn - 2016667) * 0.06) * 100) / 100;
}

function lteEarfcnToMhz(earfcn: number): number | null {
  const tbl: Array<[number, number, number, number]> = [
    [0, 599, 2110, 0], [600, 1199, 1930, 600], [1200, 1949, 1805, 1200],
    [1950, 2399, 2110, 1950], [2400, 2649, 869, 2400], [2750, 3449, 2620, 2750],
    [3450, 3799, 925, 3450], [6150, 6449, 791, 6150], [9210, 9659, 758, 9210],
    [37750, 38249, 2570, 37750], [38650, 39649, 2300, 38650], [39650, 41589, 2496, 39650],
    [66436, 67335, 2110, 66436],
  ];
  for (const [lo, hi, base, off] of tbl) {
    if (earfcn >= lo && earfcn <= hi) return Math.round((base + 0.1 * (earfcn - off)) * 10) / 10;
  }
  return null;
}

function buildRfObservation(conn: any, diag: any): ServingRfObservation {
  const modem = conn?.modem || {};
  const srv = modem.serving || {};
  const sig = modem.signal || {};
  const loc = modem.cell_location || {};
  const atcc = modem.at_cells || {};
  const atsv = atcc.serving || null;
  const atendc = atcc.endc_nr || null;
  const atca: any[] = Array.isArray(modem.at_carriers) ? modem.at_carriers : [];
  const ta = diag?.ta || null;

  const operator = String(srv.plmn_description || '');
  const isEndc = Boolean(atcc.is_endc || atendc);
  const nr0 = Array.isArray(ta?.nr) && ta.nr.length ? ta.nr[0] : null;
  const lte0 = Array.isArray(ta?.lte) && ta.lte.length ? ta.lte[0] : null;

  const isNr = Boolean(
    isEndc ||
      sig.type === '5gnr' ||
      (Array.isArray(srv.radio_interface) && srv.radio_interface.includes('5gnr')) ||
      atsv?.rat === 'NR' ||
      nr0,
  );
  const tech = isNr ? 'NR' : atsv?.rat === 'LTE' || sig.type === 'lte' || lte0 ? 'LTE' : String(atsv?.rat || '');
  const nrMode: 'SA' | 'NSA' | '' = isNr ? (isEndc ? 'NSA' : 'SA') : '';

  let primaryBand = '';
  let primaryBwMhz: number | null = null;
  let primaryFreqMhz: number | null = null;

  if (nr0 && !isEndc) {
    if (nr0.band) primaryBand = `n${nr0.band}`;
    if (nr0.bw) primaryBwMhz = Number(nr0.bw);
    if (nr0.arfcn) primaryFreqMhz = nrArfcnToMhz(Number(nr0.arfcn));
  } else if (atsv) {
    if (atsv.band) primaryBand = `${atsv.rat === 'NR' ? 'n' : 'B'}${atsv.band}`;
    if (atsv.bw_mhz) primaryBwMhz = Number(atsv.bw_mhz);
    if (atsv.arfcn) {
      primaryFreqMhz = atsv.rat === 'NR' ? nrArfcnToMhz(Number(atsv.arfcn)) : lteEarfcnToMhz(Number(atsv.arfcn));
    }
  } else if (loc?.nr5g_arfcn?.arfcn) {
    primaryFreqMhz = nrArfcnToMhz(Number(loc.nr5g_arfcn.arfcn));
  }

  const carriers: NonNullable<ServingRfObservation['carriers']> = [];
  for (const c of atca) {
    if (!c?.band) continue;
    const rat = String(c.rat || tech);
    carriers.push({
      tech: rat,
      band: `${rat === 'NR' ? 'n' : 'B'}${c.band}`,
      freqMhz: c.arfcn ? (rat === 'NR' ? nrArfcnToMhz(Number(c.arfcn)) : lteEarfcnToMhz(Number(c.arfcn))) : null,
      bwMhz: c.bw_mhz ? Number(c.bw_mhz) : null,
    });
  }
  if (atendc?.band) {
    carriers.push({
      tech: 'NR',
      band: `n${atendc.band}`,
      freqMhz: atendc.arfcn ? nrArfcnToMhz(Number(atendc.arfcn)) : null,
      bwMhz: atendc.bw_mhz ? Number(atendc.bw_mhz) : null,
    });
  }

  const rsrpDbm =
    nr0?.rsrp != null
      ? Number(nr0.rsrp)
      : loc?.nr5g_cell_information?.rsrp != null && !isEndc
      ? Number(loc.nr5g_cell_information.rsrp)
      : sig.rsrp != null
      ? Number(sig.rsrp)
      : atsv?.rsrp != null
      ? Number(atsv.rsrp)
      : null;

  let strongSameFreqNeighborDeltaDb: number | null = null;
  if (rsrpDbm != null && Array.isArray(ta?.nr_nb)) {
    const srvArfcn = nr0?.arfcn ?? atsv?.arfcn ?? null;
    const srvPci = nr0?.pci ?? atsv?.pci ?? null;
    for (const nb of ta.nr_nb) {
      if (!Array.isArray(nb) || nb.length < 4) continue;
      if (srvArfcn != null && Number(nb[0]) !== Number(srvArfcn)) continue;
      if (srvPci != null && Number(nb[1]) === Number(srvPci)) continue;
      const nbRsrp = Number(nb[3]);
      if (!Number.isFinite(nbRsrp)) continue;
      const delta = rsrpDbm - nbRsrp;
      if (delta >= -15 && delta <= 12) {
        if (strongSameFreqNeighborDeltaDb == null || delta < strongSameFreqNeighborDeltaDb) {
          strongSameFreqNeighborDeltaDb = delta;
        }
      }
    }
  }

  return {
    operator,
    tech,
    nrMode,
    primaryBand,
    primaryFreqMhz,
    primaryBwMhz,
    carriers,
    taDistanceM: ta?.ta_distance_m != null ? Number(ta.ta_distance_m) : null,
    taTech: String(ta?.ta_tech || tech),
    taScsKhz: ta?.ta_scs_khz != null ? Number(ta.ta_scs_khz) : nr0?.scs != null ? Number(nr0.scs) : null,
    pathLossDb: null,
    rsrpDbm,
    beamPorts: null,
    beamMassiveMimo: Boolean(ta?.beam_massive_mimo),
    servingRi: ta?.serving_ri != null ? Number(ta.serving_ri) : null,
    strongSameFreqNeighborDeltaDb,
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, any> = {},
  children: Array<Node | string | null | undefined | false> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'style') node.setAttribute('style', String(v));
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') (node as any)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const ch of children) {
    if (ch == null || ch === false) continue;
    node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
  }
  return node;
}

export function mountAnatelMap(container: HTMLElement, bridge: AnatelBridge): () => void {
  let destroyed = false;
  const isDark = detectDarkMode();

  // App state
  let localMeta: LocalAnatelMeta | null = null;
  let pinCache: ClientPinCache | null = null;
  let syncState: SyncProgress = { running: false, phase: '', progress: 0, error: '' };
  let syncUf = 'ALL';

  let fltOp = '';
  let fltTech = '';
  let fltBand = '';
  let fltMassive = false;
  let fltShowSei = true;
  let fltSeiOnly = false;
  let searchText = '';

  let mapStyleMode: MapStyleMode = 'vector';
  let userLoc: { lat: number; lon: number } | null = null;
  let pickLocationMode = false;

  let autoDiag = readBool(LS_AUTO_DIAG, true);
  let autoEst = readBool(LS_AUTO_EST, true);
  let connData: any = null;
  let diagData: any = null;
  let ownedByAnatel = false;
  let forcingTa = false;

  let inViewCount = 0;
  let estimatedTowers: any[] = [];
  let openedSites: AnatelSiteRecord[] = [];
  let selectedStationId: number | null = null;
  let selectedTech: string | null = null;
  let hasAutoZoomed = false;

  let map: maplibregl.Map | null = null;
  let styleReady = false;
  let pollTimer: number | null = null;
  let toastTimer: number | null = null;
  let toastEl: HTMLElement | null = null;
  let animRaf: number | null = null;
  let prevNodes: RenderNode[] = [];
  let prevClustered = true;
  let prevZoomBucket: number | null = null;

  function stopAnimation() {
    if (animRaf != null) {
      window.cancelAnimationFrame(animRaf);
      animRaf = null;
    }
  }

  document.body.classList.add('gx3000-anatel-wide');
  const root = el('div', { class: 'ef-root an-wrap' });
  try {
    const themePref = window.localStorage.getItem('ef_gx3000_theme') || 'auto';
    if (themePref !== 'auto') root.setAttribute('data-ef-theme', themePref);
  } catch {
    // ignore
  }
  container.innerHTML = '';
  container.appendChild(root);

  const showToast = (msg: string) => {
    if (toastEl) toastEl.remove();
    if (toastTimer != null) window.clearTimeout(toastTimer);
    toastEl = el('div', { class: 'an-toast' }, [msg]);
    root.appendChild(toastEl);
    toastTimer = window.setTimeout(() => {
      toastEl?.remove();
      toastEl = null;
    }, 3200);
  };

  // Sections we re-render selectively (keeping MapLibre canvas untouched!)
  const headerBar = el('div', { class: 'ef-head' });
  const syncStatusSlot = el('div');
  const filterBar = el('div', { class: 'ef-card' });
  const mainGrid = el('div', { class: 'an-main-grid' });
  const mapShell = el('div', { class: 'an-map-shell' });
  const mapCanvas = el('div', { class: 'an-map-canvas' });
  const mapTopOverlay = el('div', { class: 'an-map-top' });
  const siteCardSlot = el('div');
  const sideCol = el('div', { class: 'an-side' });
  const rfCard = el('div', { class: 'ef-card' });
  const locCard = el('div', { class: 'ef-card' });
  const estCard = el('div', { class: 'ef-card' });

  mapShell.append(mapCanvas, mapTopOverlay, siteCardSlot);
  sideCol.append(rfCard, locCard, estCard);
  mainGrid.append(mapShell, sideCol);
  root.append(headerBar, syncStatusSlot, filterBar, mainGrid);

  function getSelectedSite(): AnatelSiteRecord | null {
    if (!openedSites.length) return null;
    return openedSites.find((s) => s.station_id === selectedStationId) || openedSites[0] || null;
  }

  function registerPinImages(m: maplibregl.Map) {
    const stroke = isDark ? '#0b1118' : '#ffffff';
    for (const hex of ALL_PIN_COLORS) {
      for (const isSei of [false, true]) {
        const id = pinImageId(hex, isSei);
        if (!m.hasImage(id)) {
          const img = renderCompositePinImageData(hex, stroke, 64, isSei);
          m.addImage(id, img, { pixelRatio: 2 });
        }
      }
    }
  }

  function ensureMapLayers(m: maplibregl.Map) {
    registerPinImages(m);
    const strokeHex = isDark ? '#0F172A' : '#FFFFFF';

    if (!m.getSource(SRC_SECTORS)) m.addSource(SRC_SECTORS, { type: 'geojson', data: EMPTY_FC });
    if (!m.getSource(SRC_TA_RING)) m.addSource(SRC_TA_RING, { type: 'geojson', data: EMPTY_FC });
    if (!m.getSource(SRC_EST_LINK)) m.addSource(SRC_EST_LINK, { type: 'geojson', data: EMPTY_FC });
    if (!m.getSource(SRC_SITES)) m.addSource(SRC_SITES, { type: 'geojson', data: EMPTY_FC });
    if (!m.getSource(SRC_SELECTED)) m.addSource(SRC_SELECTED, { type: 'geojson', data: EMPTY_FC });
    if (!m.getSource(SRC_USER_LOC)) m.addSource(SRC_USER_LOC, { type: 'geojson', data: EMPTY_FC });

    if (!m.getLayer('an-sectors-fill')) {
      m.addLayer({
        id: 'an-sectors-fill',
        type: 'fill',
        source: SRC_SECTORS,
        paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.2 },
      });
      m.addLayer({
        id: 'an-sectors-line',
        type: 'line',
        source: SRC_SECTORS,
        paint: { 'line-color': ['get', 'c'], 'line-width': 1.4, 'line-opacity': 0.7 },
      });
    }

    if (!m.getLayer('an-ta-fill')) {
      m.addLayer({
        id: 'an-ta-fill',
        type: 'fill',
        source: SRC_TA_RING,
        paint: { 'fill-color': '#0EA5E9', 'fill-opacity': 0.06 },
      });
      m.addLayer({
        id: 'an-ta-line',
        type: 'line',
        source: SRC_TA_RING,
        paint: {
          'line-color': '#0EA5E9',
          'line-width': 1.6,
          'line-dasharray': [4, 3],
          'line-opacity': 0.78,
        },
      });
    }

    if (!m.getLayer('an-est-link-casing')) {
      m.addLayer({
        id: 'an-est-link-casing',
        type: 'line',
        source: SRC_EST_LINK,
        paint: {
          'line-color': strokeHex,
          'line-width': ['case', ['==', ['get', 'rank'], 1], 4.2, 2.8],
          'line-opacity': ['case', ['==', ['get', 'rank'], 1], 0.75, 0.38],
        },
      });
      m.addLayer({
        id: 'an-est-link',
        type: 'line',
        source: SRC_EST_LINK,
        paint: {
          'line-color': ['case', ['==', ['get', 'rank'], 1], SEI_ACCENT_HEX, '#0EA5E9'],
          'line-width': ['case', ['==', ['get', 'rank'], 1], 2.4, 1.6],
          'line-dasharray': [3, 2],
          'line-opacity': ['case', ['==', ['get', 'rank'], 1], 0.95, 0.55],
        },
      });
    }

    if (!m.getLayer('an-points')) {
      m.addLayer({
        id: 'an-points',
        type: 'circle',
        source: SRC_SITES,
        filter: ['all', ['has', 'id'], ['!', ['has', 'img']]],
        paint: {
          'circle-color': ['get', 'c'],
          'circle-radius': ['get', 'r'],
          'circle-opacity': ['get', 'o'],
          'circle-stroke-width': 1.6,
          'circle-stroke-color': ['get', 'sc'],
          'circle-opacity-transition': { duration: 180 },
        },
      });
    }

    if (!m.getLayer('an-point-pins')) {
      m.addLayer({
        id: 'an-point-pins',
        type: 'symbol',
        source: SRC_SITES,
        filter: ['has', 'img'],
        layout: {
          'icon-image': ['get', 'img'],
          'icon-size': ['get', 'is'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-opacity': ['get', 'o'],
          'icon-opacity-transition': { duration: 180 },
        },
      });
    }

    if (!m.getLayer('an-clusters')) {
      m.addLayer({
        id: 'an-clusters',
        type: 'circle',
        source: SRC_SITES,
        filter: ['has', 't'],
        paint: {
          'circle-color': ['get', 'c'],
          'circle-radius': ['get', 'r'],
          'circle-opacity': ['get', 'o'],
          'circle-stroke-width': 2,
          'circle-stroke-color': strokeHex,
          'circle-opacity-transition': { duration: 180 },
        },
      });
    }

    if (!m.getLayer('an-cluster-count')) {
      m.addLayer({
        id: 'an-cluster-count',
        type: 'symbol',
        source: SRC_SITES,
        filter: ['has', 't'],
        layout: {
          'text-field': ['get', 't'],
          'text-size': 11,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': '#ffffff',
          'text-opacity': ['get', 'o'],
          'text-opacity-transition': { duration: 140 },
        },
      });
    }

    if (!m.getLayer('an-selected-pin')) {
      m.addLayer({
        id: 'an-selected-pin',
        type: 'symbol',
        source: SRC_SELECTED,
        layout: {
          'icon-image': ['get', 'img'],
          'icon-size': 1.15,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    if (!m.getLayer('an-user-dot')) {
      m.addLayer({
        id: 'an-user-dot',
        type: 'circle',
        source: SRC_USER_LOC,
        paint: {
          'circle-radius': 8.5,
          'circle-color': '#0284C7',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3,
        },
      });
    }
  }

  function updateOverlays() {
    if (!map || !styleReady) return;
    const sel = getSelectedSite();
    const selSrc = map.getSource(SRC_SELECTED) as maplibregl.GeoJSONSource | undefined;
    selSrc?.setData(
      sel
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [sel.lon, sel.lat] },
                properties: { img: pinImageId(entityColorHex(sel.entity), Boolean(sel.is_sei)) },
              },
            ],
          }
        : EMPTY_FC,
    );

    const secSrc = map.getSource(SRC_SECTORS) as maplibregl.GeoJSONSource | undefined;
    secSrc?.setData(buildFocusedSectorsGeoJson(sel, selectedTech, map.getZoom()));

    const userSrc = map.getSource(SRC_USER_LOC) as maplibregl.GeoJSONSource | undefined;
    userSrc?.setData(
      userLoc
        ? {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [userLoc.lon, userLoc.lat] }, properties: {} }],
          }
        : EMPTY_FC,
    );

    const taDist = diagData?.ta?.ta_distance_m != null ? Number(diagData.ta.ta_distance_m) : null;
    const taSrc = map.getSource(SRC_TA_RING) as maplibregl.GeoJSONSource | undefined;
    taSrc?.setData(userLoc && taDist != null && taDist > 20 ? buildCircleGeoJson(userLoc.lat, userLoc.lon, taDist) : EMPTY_FC);

    const linkSrc = map.getSource(SRC_EST_LINK) as maplibregl.GeoJSONSource | undefined;
    const top = estimatedTowers[0];
    const linkFeatures: GeoJSON.Feature[] = [];
    if (userLoc && top && top.lat != null && top.lon != null) {
      const showSecondaries = top.confidence !== 'high';
      const maxLinks = top.confidence === 'tie' ? 3 : showSecondaries ? 2 : 1;
      for (let i = maxLinks - 1; i >= 0; i--) {
        const tw = estimatedTowers[i];
        if (!tw || tw.lat == null || tw.lon == null) continue;
        if (i > 0 && (tw.probability_pct ?? 0) < 15) continue;
        linkFeatures.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[userLoc.lon, userLoc.lat], [tw.lon, tw.lat]] },
          properties: { rank: i + 1 },
        });
      }
    }
    linkSrc?.setData(linkFeatures.length ? { type: 'FeatureCollection', features: linkFeatures } : EMPTY_FC);
  }

  /** Purely local <2 ms viewport query with Efira-style 230ms cubic ease-out cluster/pin glide animations. */
  function renderViewport() {
    if (!map || !styleReady) return;
    const src = map.getSource(SRC_SITES) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (!pinCache) {
      stopAnimation();
      prevNodes = [];
      inViewCount = 0;
      src.setData(EMPTY_FC);
      renderMapTopOverlay();
      return;
    }

    const b = map.getBounds();
    const zoom = map.getZoom();
    const zoomBucket = Math.floor(zoom * 2);
    const dotR = dotRadiusForZoom(zoom);
    const useIcons = dotR >= ICON_MIN_RADIUS;
    const iconScale = Math.min(0.95, Math.max(0.65, dotR / 8.5));
    const defaultStroke = isDark ? '#0F172A' : '#FFFFFF';
    const filter = {
      operator: fltOp,
      tech: fltTech,
      band: fltBand.trim(),
      massiveMimo: fltMassive,
      showSei: fltShowSei,
      seiOnly: fltSeiOnly,
    };

    const vp = pinCache.queryViewport(
      b.getSouth(),
      b.getNorth(),
      b.getWest(),
      b.getEast(),
      zoom,
      filter,
      CLUSTER_BELOW_ZOOM,
      2500,
    );
    inViewCount = vp.total;

    const nowClustered = vp.mode === 'clusters';
    const nextNodes: RenderNode[] =
      vp.mode === 'clusters'
        ? vp.clusters.map((cl) => {
            if (cl.count === 1 && cl.station_id != null && cl.entity) {
              const col = entityColorHex(cl.entity);
              const isSei = Boolean(cl.is_sei);
              return {
                lat: cl.lat,
                lon: cl.lon,
                radius: dotR,
                color: col,
                stroke: isSei ? SEI_ACCENT_HEX : defaultStroke,
                opacity: 0.96,
                id: cl.station_id,
                ...(useIcons ? { img: pinImageId(col, isSei), iconScale } : {}),
              };
            }
            return {
              lat: cl.lat,
              lon: cl.lon,
              radius: clusterRadius(cl.count),
              color: clusterColor(cl.count),
              stroke: defaultStroke,
              opacity: 0.9,
              label: abbreviateCount(cl.count),
            };
          })
        : vp.pins.map((p) => {
            const col = entityColorHex(p.entity);
            const isSei = Boolean(p.is_sei);
            return {
              lat: p.lat,
              lon: p.lon,
              radius: dotR,
              color: col,
              stroke: isSei ? SEI_ACCENT_HEX : defaultStroke,
              opacity: 0.96,
              id: p.station_id,
              ...(useIcons ? { img: pinImageId(col, isSei), iconScale } : {}),
            };
          });

    const before = prevNodes;
    const wasClustered = prevClustered;
    const zoomChanged = prevZoomBucket !== null && prevZoomBucket !== zoomBucket;

    prevNodes = nextNodes;
    prevClustered = nowClustered;
    prevZoomBucket = zoomBucket;

    stopAnimation();
    const finalFc = buildNodesFc(nextNodes);
    updateOverlays();
    renderMapTopOverlay();

    // Match Efira: animate Clusters<->Clusters, Clusters->Pins, Pins->Clusters (never Pins->Pins)
    const shouldAnimate =
      (wasClustered || nowClustered) &&
      zoomChanged &&
      before.length > 0 &&
      nextNodes.length > 0 &&
      nextNodes.length <= MAX_ANIM_NODES;

    if (!shouldAnimate) {
      // Soft fade-in when pins first populate
      if (before.length === 0 && nextNodes.length > 0 && nextNodes.length <= MAX_ANIM_NODES) {
        src.setData(buildNodesFc(nextNodes.map((n) => ({ ...n, opacity: 0.15 }))));
        const t0 = performance.now();
        const fadeStep = (now: number) => {
          if (destroyed) return;
          const raw = Math.min(1, (now - t0) / 180);
          const eased = 1 - Math.pow(1 - raw, 3);
          if (raw >= 1) {
            animRaf = null;
            src.setData(finalFc);
          } else {
            src.setData(buildNodesFc(nextNodes.map((n) => ({ ...n, opacity: 0.15 + (n.opacity - 0.15) * eased }))));
            animRaf = window.requestAnimationFrame(fadeStep);
          }
        };
        animRaf = window.requestAnimationFrame(fadeStep);
        return;
      }
      src.setData(finalFc);
      return;
    }

    const maxGlideDeg = Math.max(0.03, Math.min(9.0, 360 / (Math.pow(2, Math.min(zoom, 12)) * 2.4)));
    const maxGlideD2 = maxGlideDeg * maxGlideDeg;
    const starts = nextNodes.map((n) => nearestNode(n, before, maxGlideD2));
    const t0 = performance.now();

    const step = (now: number) => {
      if (destroyed) return;
      const raw = Math.min(1, (now - t0) / ANIM_DURATION_MS);
      const eased = 1 - Math.pow(1 - raw, 3);
      if (raw >= 1) {
        animRaf = null;
        src.setData(finalFc);
      } else {
        const interp: RenderNode[] = nextNodes.map((n, i) => {
          const s = starts[i];
          return {
            ...n,
            lat: s.lat + (n.lat - s.lat) * eased,
            lon: s.lon + (n.lon - s.lon) * eased,
            radius: s.radius + (n.radius - s.radius) * eased,
            opacity: s.opacity + (n.opacity - s.opacity) * eased,
          };
        });
        src.setData(buildNodesFc(interp));
        animRaf = window.requestAnimationFrame(step);
      }
    };
    animRaf = window.requestAnimationFrame(step);
  }

  function focusSiteOnMap(site: AnatelSiteRecord, minZoom?: number) {
    if (!map) return;
    const w = mapCanvas.clientWidth || window.innerWidth;
    const h = mapCanvas.clientHeight || 580;
    if (w >= 760) {
      const panelW = Math.min(440, w - 24);
      const panelRightEdge = 12 + panelW;
      const freeRightCenter = panelRightEdge + (w - panelRightEdge) / 2;
      const offsetX = Math.round(freeRightCenter - w / 2);
      map.easeTo({
        center: [site.lon, site.lat],
        offset: [offsetX, 0],
        ...(minZoom != null ? { zoom: Math.max(map.getZoom(), minZoom) } : {}),
        duration: 450,
      });
      return;
    }
    const offsetY = Math.round(Math.min(200, h * 0.3));
    map.easeTo({
      center: [site.lon, site.lat],
      offset: [0, -offsetY],
      ...(minZoom != null ? { zoom: Math.max(map.getZoom(), minZoom) } : {}),
      duration: 450,
    });
  }

  async function openStationsByIds(ids: number[], minZoom?: number) {
    if (!ids.length) return;
    const sites = await getLocalSitesByIds(ids);
    if (!sites.length || destroyed) return;
    openedSites = sites;
    selectedStationId = sites[0].station_id;
    selectedTech = defaultTechForSite(sites[0]);
    updateOverlays();
    renderSiteCard();
    focusSiteOnMap(sites[0], minZoom);
  }

  function closeSiteCard() {
    openedSites = [];
    selectedStationId = null;
    selectedTech = null;
    updateOverlays();
    renderSiteCard();
  }

  async function recomputeEstimation() {
    if (!autoEst || !pinCache || !userLoc) {
      estimatedTowers = [];
      updateOverlays();
      renderEstCard();
      return;
    }
    const obs = buildRfObservation(connData, diagData);
    const res = await estimateLocalServingTowers(
      pinCache,
      userLoc.lat,
      userLoc.lon,
      obs.operator,
      obs.tech,
      obs.primaryBand,
      15,
      obs.taDistanceM ?? null,
      Boolean(obs.beamMassiveMimo),
      obs,
    );
    if (destroyed) return;
    estimatedTowers = res;
    updateOverlays();
    renderEstCard();
  }

  async function saveLocation(lat: number, lon: number, pan = true) {
    userLoc = { lat, lon };
    pickLocationMode = false;
    if (pan && map) {
      map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 13.5), duration: 500 });
    }
    updateOverlays();
    renderLocCard();
    await bridge.setLocation(lat.toFixed(6), lon.toFixed(6)).catch(() => {});
    await recomputeEstimation();
  }

  async function handleSync() {
    if (syncState.running) return;
    try {
      const sid = bridge.getSessionId ? bridge.getSessionId() : '';
      const authHeaders: Record<string, string> = sid ? { Authorization: `Bearer ${sid}` } : {};
      const res = await syncAnatelLocally(syncUf === 'ALL' ? '' : syncUf, authHeaders, (p) => {
        syncState = p;
        renderHeaderBar();
      });
      if (destroyed) return;
      localMeta = res.meta;
      pinCache = res.pinCache;
      syncState = { running: false, phase: '', progress: 1, error: '' };
      showToast(`Synced ${res.meta.totalSites.toLocaleString()} ERBs locally (IndexedDB)`);
      renderHeaderBar();
      renderViewport();
      await recomputeEstimation();
    } catch (e: any) {
      syncState = { running: false, phase: '', progress: 0, error: String(e?.message || e) };
      renderHeaderBar();
    }
  }

  async function handleClearDb() {
    await clearLocalAnatelDb();
    localMeta = null;
    pinCache = null;
    estimatedTowers = [];
    closeSiteCard();
    renderHeaderBar();
    renderViewport();
    renderEstCard();
    showToast('Local Anatel cache cleared');
  }

  function openForceTaDialog() {
    const bg = el('div', { class: 'an-modal-bg', onClick: () => bg.remove() });
    const modal = el(
      'div',
      { class: 'an-modal', onClick: (ev: Event) => ev.stopPropagation() },
      [
        el('h3', {}, ['Force Timing Advance (Re-attach)']),
        el('p', { class: 'an-sub', style: 'margin:0;line-height:1.55;font-size:13px' }, [
          'Timing Advance (0xB88A / 0xB168) is sent by the cell during Random Access (RACH). Cycling the radio (AT+CFUN=4 → AT+CFUN=1 + wan_5g reconnect) takes ~6 seconds and briefly interrupts cellular internet to capture a fresh TA.',
        ]),
        el('div', { class: 'an-row', style: 'justify-content:flex-end;margin-top:4px' }, [
          el('button', { class: 'ef-btn', onClick: () => bg.remove() }, ['Cancel']),
          el(
            'button',
            {
              class: 'ef-btn primary',
              onClick: async () => {
                bg.remove();
                forcingTa = true;
                renderRfCard();
                try {
                  await bridge.forceTa();
                  showToast('Radio re-attach triggered — waiting for RACH TA…');
                } catch (e: any) {
                  showToast('Force TA failed: ' + String(e?.message || e));
                } finally {
                  window.setTimeout(() => {
                    forcingTa = false;
                    renderRfCard();
                  }, 7000);
                }
              },
            },
            ['Re-attach & Capture TA'],
          ),
        ]),
      ],
    );
    bg.appendChild(modal);
    root.appendChild(bg);
  }

  // --- UI Renderers ---
  function renderHeaderBar() {
    headerBar.innerHTML = '';
    syncStatusSlot.innerHTML = '';
    const ufSel = el(
      'select',
      {
        class: 'an-select',
        disabled: syncState.running,
        onChange: (ev: any) => {
          syncUf = ev.target.value;
        },
      },
      BRAZIL_UFS.map((u) => el('option', { value: u, selected: u === syncUf }, [u === 'ALL' ? 'All Brazil' : u])),
    );

    headerBar.append(
      el('div', { class: 'ef-brand' }, [
        el('h2', { class: 'ef-title' }, ['Anatel ERBs map']),
        el('div', { class: 'ef-sub' }, [
          localMeta
            ? el('span', { class: 'ef-chip good' }, [
                `${localMeta.totalSites.toLocaleString()} ERBs · ${localMeta.ufFilter}`,
              ])
            : el('span', { class: 'ef-chip warn' }, ['No local DB']),
          localMeta?.seiSites
            ? el('span', { class: 'ef-chip sei' }, [`${localMeta.seiSites.toLocaleString()} SEI`])
            : null,
          el('span', {}, ['Browser IndexedDB cache · zero router storage']),
        ]),
      ]),
      el('div', { class: 'ef-acts' }, [
        ufSel,
        el(
          'button',
          {
            class: 'ef-btn primary',
            disabled: syncState.running,
            onClick: handleSync,
          },
          [syncState.running ? 'Syncing…' : localMeta ? 'Update DB' : 'Download DB'],
        ),
        localMeta
          ? el('button', { class: 'ef-btn danger', disabled: syncState.running, onClick: handleClearDb }, ['Clear'])
          : null,
        el('a', { class: 'ef-btn', style: 'text-decoration:none', href: bridge.diagUrl }, ['Diagnostics']),
        el('a', { class: 'ef-btn', style: 'text-decoration:none', href: bridge.connUrl }, ['Connection Info']),
      ]),
    );

    if (syncState.running || syncState.error) {
      syncStatusSlot.appendChild(
        el('div', { class: 'ef-card' }, [
          el('div', { class: 'an-progress-wrap', style: 'margin-top:0' }, [
            el('span', { class: 'an-sub', style: syncState.error ? 'color:var(--ef-bad)' : '' }, [
              syncState.error ? `Sync error: ${syncState.error}` : syncState.phase,
            ]),
            syncState.running
              ? el('div', { class: 'an-progress-track' }, [
                  el('div', {
                    class: 'an-progress-fill',
                    style: `width:${Math.round(Math.max(4, syncState.progress * 100))}%`,
                  }),
                ])
              : null,
          ]),
        ]),
      );
    }
  }

  function renderFilterBar() {
    filterBar.innerHTML = '';

    const searchWrap = el('div', { class: 'an-search-box' });
    const suggestBox = el('div', { class: 'an-suggest', style: 'display:none' });

    const refreshSuggestions = () => {
      suggestBox.innerHTML = '';
      if (!pinCache || searchText.trim().length < 2) {
        suggestBox.style.display = 'none';
        return;
      }
      const list: AnatelSuggestion[] = pinCache.getSuggestions(
        searchText,
        {
          operator: fltOp,
          tech: fltTech,
          band: fltBand.trim(),
          massiveMimo: fltMassive,
          showSei: fltShowSei,
          seiOnly: fltSeiOnly,
        },
        16,
      );
      if (!list.length) {
        suggestBox.style.display = 'none';
        return;
      }
      for (const s of list) {
        suggestBox.appendChild(
          el(
            'div',
            {
              class: 'an-suggest-item',
              onClick: () => {
                searchText = s.label;
                searchInput.value = s.label;
                suggestBox.style.display = 'none';
                if (s.stationId != null) {
                  openStationsByIds([s.stationId], 15.6);
                } else {
                  map?.flyTo({ center: [s.lon, s.lat], zoom: s.kind === 'city' ? 12.2 : 15.6, duration: 650 });
                }
              },
            },
            [
              el('strong', { style: 'font-size:12.5px' }, [s.label]),
              el('span', { class: 'an-sub' }, [s.subtitle]),
            ],
          ),
        );
      }
      suggestBox.style.display = 'block';
    };

    const searchInput = el('input', {
      class: 'an-input',
      type: 'search',
      placeholder: 'Search station #, city, or SEI…',
      value: searchText,
      onInput: (ev: any) => {
        searchText = ev.target.value;
        refreshSuggestions();
      },
      onFocus: refreshSuggestions,
      onBlur: () => window.setTimeout(() => (suggestBox.style.display = 'none'), 180),
    });
    searchWrap.append(searchInput, suggestBox);

    const opSel = el(
      'select',
      {
        class: 'an-select',
        onChange: (ev: any) => {
          fltOp = ev.target.value;
          renderViewport();
        },
      },
      OPERATORS.map((o) => el('option', { value: o, selected: o === fltOp }, [o || 'All Operators'])),
    );

    const techSel = el(
      'select',
      {
        class: 'an-select',
        onChange: (ev: any) => {
          fltTech = ev.target.value;
          renderViewport();
        },
      },
      TECHS.map((t) => el('option', { value: t, selected: t === fltTech }, [t || 'All Tech'])),
    );

    const bandInput = el('input', {
      class: 'an-input',
      style: 'width:90px',
      placeholder: 'Band (78,3…)',
      value: fltBand,
      onInput: (ev: any) => {
        fltBand = ev.target.value;
        renderViewport();
      },
    });

    const mkCheck = (label: string, checked: boolean, onChange: (v: boolean) => void) =>
      el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer' }, [
        el('input', { type: 'checkbox', checked, onChange: (ev: any) => onChange(Boolean(ev.target.checked)) }),
        label,
      ]);

    filterBar.appendChild(
      el('div', { class: 'an-row' }, [
        searchWrap,
        opSel,
        techSel,
        bandInput,
        mkCheck('mMIMO', fltMassive, (v) => {
          fltMassive = v;
          renderViewport();
        }),
        mkCheck('Show SEI', fltShowSei, (v) => {
          fltShowSei = v;
          if (!v) fltSeiOnly = false;
          renderFilterBar();
          renderViewport();
        }),
        mkCheck('SEI Only', fltSeiOnly, (v) => {
          fltSeiOnly = v;
          if (v) fltShowSei = true;
          renderFilterBar();
          renderViewport();
        }),
      ]),
    );
  }

  function renderMapTopOverlay() {
    mapTopOverlay.innerHTML = '';
    const styles: Array<[MapStyleMode, string]> = [
      ['vector', 'Vector'],
      ['satellite', 'Satellite'],
      ['osm', 'OSM'],
    ];
    const bar = el(
      'div',
      { class: 'an-pill-bar' },
      styles.map(([mode, lbl]) =>
        el(
          'button',
          {
            class: mode === mapStyleMode ? 'active' : '',
            onClick: () => {
              if (mode === mapStyleMode || !map) return;
              mapStyleMode = mode;
              styleReady = false;
              map.setStyle(resolveMapStyle(mode, isDark));
              renderMapTopOverlay();
            },
          },
          [lbl],
        ),
      ),
    );
    mapTopOverlay.appendChild(bar);

    if (pinCache) {
      mapTopOverlay.appendChild(
        el('span', { class: 'an-map-badge' }, [`${inViewCount.toLocaleString()} in view`]),
      );
    }
    if (pickLocationMode) {
      mapTopOverlay.appendChild(
        el('span', { class: 'an-map-badge warn' }, ['Click anywhere on map to set your location…']),
      );
    }
  }

  function renderSiteCard() {
    siteCardSlot.innerHTML = '';
    const site = getSelectedSite();
    if (!site) return;

    const opColor = entityColorHex(site.entity);
    const displayId = siteDisplayId(site);
    const techs = site.techs || [];
    const activeTechObj = techs.find((t) => t.tech === selectedTech) || techs[0] || null;
    const upgradedSet = new Set((site.sei_upgraded_bands || []).map((b) => b.toUpperCase()));

    const card = el('div', { class: `an-site-card${site.is_sei ? ' sei' : ''}` });

    card.appendChild(
      el('div', { class: 'an-site-hd' }, [
        el('span', { style: `width:11px;height:11px;border-radius:50%;background:${opColor};flex-shrink:0` }),
        el('div', { style: 'flex:1;min-width:0' }, [
          el('div', { class: 'an-row', style: 'gap:6px' }, [
            el('strong', { style: 'font-size:13.5px' }, [site.entity]),
            site.is_sei ? el('span', { class: 'ef-chip sei' }, [site.sei_upgrade ? 'SEI Upgrade' : 'SEI']) : null,
            site.has_massive_mimo ? el('span', { class: 'ef-chip nr' }, ['mMIMO']) : null,
          ]),
          el('div', { class: 'an-sub' }, [`${displayId} · ${site.city}/${site.uf}`]),
        ]),
        el(
          'button',
          {
            class: 'ef-btn',
            style: 'padding:4px 9px',
            onClick: () => {
              const q = encodeURIComponent(`${site.lat},${site.lon} (${site.entity} ${displayId})`);
              window.open(`https://www.google.com/maps/search/?api=1&query=${q}`, '_blank', 'noopener,noreferrer');
            },
          },
          ['Maps ↗'],
        ),
        el('button', { class: 'ef-btn', style: 'padding:4px 9px', onClick: closeSiteCard }, ['✕']),
      ]),
    );

    const body = el('div', { class: 'an-site-body' });

    if (openedSites.length > 1) {
      body.appendChild(
        el(
          'div',
          { class: 'an-row' },
          openedSites.map((s) =>
            el(
              'button',
              {
                class: `ef-btn${s.station_id === site.station_id ? ' active' : ''}`,
                style: 'padding:3px 9px;font-size:11.5px',
                onClick: () => {
                  selectedStationId = s.station_id;
                  selectedTech = defaultTechForSite(s);
                  updateOverlays();
                  renderSiteCard();
                },
              },
              [s.is_sei ? `${s.entity} (SEI)` : s.entity],
            ),
          ),
        ),
      );
    }

    if (site.is_sei) {
      body.appendChild(
        el(
          'div',
          {
            class: 'an-band-box sei',
            style: 'cursor:pointer',
            onClick: () => {
              if (site.sei_protocol) {
                navigator.clipboard?.writeText(site.sei_protocol).catch(() => {});
                showToast(`Copied SEI protocol ${site.sei_protocol}`);
              }
            },
          },
          [
            el('strong', { style: `color:${SEI_ACCENT_HEX};font-size:12px` }, [
              `${site.sei_upgrade ? 'SEI Upgrade' : 'SEI Pending'}${site.sei_protocol ? ` · ${site.sei_protocol}` : ''}${site.sei_date ? ` (${site.sei_date})` : ''}`,
            ]),
          ],
        ),
      );
    }

    if (site.address) {
      body.appendChild(el('div', { class: 'an-sub' }, [site.address]));
    }
    body.appendChild(
      el(
        'div',
        {
          class: 'an-sub an-mono',
          style: 'cursor:pointer',
          onClick: () => {
            const c = `${site.lat.toFixed(5)}, ${site.lon.toFixed(5)}`;
            navigator.clipboard?.writeText(c).catch(() => {});
            showToast(`Copied ${c}`);
          },
        },
        [`${site.lat.toFixed(5)}, ${site.lon.toFixed(5)} (click to copy)`],
      ),
    );

    if (techs.length) {
      body.appendChild(
        el(
          'div',
          { class: 'an-row' },
          techs.map((tc) =>
            el(
              'button',
              {
                class: `ef-btn${activeTechObj?.tech === tc.tech ? ' active' : ''}`,
                style: 'padding:3px 9px;font-size:11.5px',
                onClick: () => {
                  selectedTech = tc.tech;
                  updateOverlays();
                  renderSiteCard();
                },
              },
              [`${tc.tech} (${tc.bands.length})`],
            ),
          ),
        ),
      );
    }

    if (activeTechObj) {
      for (const b of activeTechObj.bands) {
        const tag = formatBandTag(b.band, activeTechObj.tech);
        const isUp =
          site.sei_upgrade &&
          (upgradedSet.has(`${activeTechObj.tech.toUpperCase()}:${b.band.toUpperCase()}`) ||
            upgradedSet.has(b.band.toUpperCase()) ||
            upgradedSet.has(tag.toUpperCase()));
        const totalBw = (b.carriers || []).reduce((acc, c) => acc + (c.bw_mhz || 0), 0);
        const meta: string[] = [];
        if (b.power_w != null) meta.push(`${b.power_w} W`);
        if (b.rru_info?.vendor) {
          meta.push(`${b.rru_info.vendor}${b.rru_info.mimo ? ` · ${b.rru_info.mimo}` : ''}${b.rru_info.massive ? ' · mMIMO' : ''}`);
        }
        if (b.date) meta.push(b.date);
        body.appendChild(
          el('div', { class: `an-band-box${isUp ? ' sei' : ''}` }, [
            el('div', { class: 'an-row an-between' }, [
              el('div', { class: 'an-row', style: 'gap:6px' }, [
                el('strong', {}, [tag]),
                b.nr_mode ? el('span', { class: 'ef-chip muted' }, [b.nr_mode]) : null,
                isUp ? el('span', { class: 'ef-chip sei' }, ['SEI']) : null,
              ]),
              el('span', { class: 'an-mono', style: 'font-size:11.5px;font-weight:600' }, [
                totalBw > 0 ? `${formatBw(totalBw)} (${formatCarriersSummary(b.carriers)})` : '—',
              ]),
            ]),
            meta.length ? el('div', { class: 'an-sub', style: 'margin-top:3px' }, [meta.join(' · ')]) : null,
          ]),
        );
      }

      if (activeTechObj.sectors?.length) {
        body.appendChild(
          el('div', {}, [
            el('div', { class: 'an-sub', style: 'margin-bottom:4px;font-weight:600' }, [
              `Sectors (${activeTechObj.sectors.length})`,
            ]),
            el(
              'div',
              { class: 'an-row', style: 'gap:4px' },
              activeTechObj.sectors.map((sec) => {
                const p = [
                  `${sec.azimuth}°`,
                  sec.beamwidth != null ? `BW ${sec.beamwidth}°` : '',
                  sec.height_m != null ? `H ${sec.height_m}m` : '',
                  sec.tilt != null ? `T ${sec.tilt}°` : '',
                ].filter(Boolean);
                return el('span', { class: 'ef-chip muted an-mono' }, [p.join(' · ')]);
              }),
            ),
          ]),
        );
      }
    }

    card.appendChild(body);
    siteCardSlot.appendChild(card);
  }

  function renderRfCard() {
    rfCard.innerHTML = '';
    const obs = buildRfObservation(connData, diagData);
    const ta = diagData?.ta || null;
    const running = Boolean(diagData?.running);
    const userControlled = Boolean(diagData?.user_controlled);
    const mode = String(diagData?.mode || 'stopped');

    let diagChipText = 'DIAG Off';
    let diagChipCls = 'ef-chip muted';
    if (running) {
      if (mode === 'boot') {
        diagChipText = 'DIAG Boot (Always-On)';
        diagChipCls = 'ef-chip good';
      } else if (mode === 'manual') {
        diagChipText = 'DIAG Manual';
        diagChipCls = 'ef-chip nr';
      } else {
        diagChipText = 'DIAG Auto';
        diagChipCls = 'ef-chip good';
      }
    }

    rfCard.appendChild(
      el('div', { class: 'ef-card-hd' }, [
        el('h3', {}, ['Live Serving RF & TA']),
        el('span', { class: diagChipCls }, [diagChipText]),
      ]),
    );

    const taText =
      ta?.timing_advance != null
        ? `TA ${ta.timing_advance} → ${Math.round(ta.ta_distance_m)} m (${ta.ta_source || ta.ta_tech})`
        : running
        ? 'Awaiting RACH (use Force TA if connected)'
        : 'Enable DIAG for Timing Advance';

    const caSummary = obs.carriers?.length
      ? obs.carriers.map((c) => `${c.band}${c.bwMhz ? ` ${c.bwMhz}M` : ''}`).join(' + ')
      : obs.primaryBand || '—';

    rfCard.appendChild(
      el('div', { style: 'display:flex;flex-direction:column;gap:4px' }, [
        el('div', { class: 'an-kv-row' }, [
          el('span', { class: 'an-sub' }, ['Carrier / RAT']),
          el('strong', {}, [
            `${obs.operator || '—'} · ${obs.tech || '—'}${obs.nrMode ? ` ${obs.nrMode}` : ''}`,
          ]),
        ]),
        el('div', { class: 'an-kv-row' }, [
          el('span', { class: 'an-sub' }, ['Bands']),
          el('span', { class: 'an-mono', style: 'font-weight:600' }, [caSummary]),
        ]),
        el('div', { class: 'an-kv-row' }, [
          el('span', { class: 'an-sub' }, ['RSRP']),
          el('span', { class: 'an-mono' }, [obs.rsrpDbm != null ? `${obs.rsrpDbm.toFixed(1)} dBm` : '—']),
        ]),
        el('div', { class: 'an-kv-row' }, [
          el('span', { class: 'an-sub' }, ['Timing Advance']),
          el('span', { class: 'an-mono', style: ta?.timing_advance != null ? 'color:var(--ef-ink-nr);font-weight:700' : '' }, [
            taText,
          ]),
        ]),
      ]),
    );

    const autoCheck = el('input', {
      type: 'checkbox',
      checked: autoDiag,
      disabled: userControlled,
      style: 'accent-color:var(--ef-accent)',
      onChange: async (ev: any) => {
        autoDiag = Boolean(ev.target.checked);
        writeBool(LS_AUTO_DIAG, autoDiag);
        if (autoDiag) {
          const res = await bridge.anatelAcquire().catch(() => null);
          if (res) {
            diagData = res;
            ownedByAnatel = Boolean(res.owned_by_anatel);
          }
        } else if (ownedByAnatel) {
          ownedByAnatel = false;
          await bridge.anatelRelease().catch(() => {});
          diagData = await bridge.anatelHeartbeat().catch(() => diagData);
        }
        renderRfCard();
        await recomputeEstimation();
      },
    });

    rfCard.appendChild(
      el('div', { style: 'margin-top:10px;padding-top:10px;border-top:1px solid var(--ef-line);display:flex;flex-direction:column;gap:8px' }, [
        el('label', { style: 'display:flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer' }, [
          autoCheck,
          el('span', {}, [
            userControlled
              ? 'Managed by Diagnostics page (override active)'
              : 'Auto-start Efira DIAG daemon on this page',
          ]),
        ]),
        el('div', { class: 'an-row' }, [
          el(
            'button',
            {
              class: 'ef-btn',
              disabled: forcingTa || (!running && !autoDiag && !userControlled),
              onClick: openForceTaDialog,
            },
            [forcingTa ? 'Re-attaching…' : 'Force TA (Re-attach)'],
          ),
        ]),
      ]),
    );
  }

  function renderLocCard() {
    locCard.innerHTML = '';
    locCard.appendChild(
      el('div', { class: 'ef-card-hd' }, [
        el('h3', {}, ['My Location']),
        userLoc
          ? el('span', { class: 'ef-hd-right an-mono' }, [`${userLoc.lat.toFixed(5)}, ${userLoc.lon.toFixed(5)}`])
          : el('span', { class: 'ef-chip warn' }, ['Not set']),
      ]),
    );

    const latIn = el('input', {
      class: 'an-input an-mono',
      style: 'width:110px',
      placeholder: 'Lat (-23.55)',
      value: userLoc ? userLoc.lat.toFixed(5) : '',
    });
    const lonIn = el('input', {
      class: 'an-input an-mono',
      style: 'width:110px',
      placeholder: 'Lon (-46.63)',
      value: userLoc ? userLoc.lon.toFixed(5) : '',
    });

    locCard.appendChild(
      el('div', { class: 'an-row', style: 'margin-bottom:8px' }, [
        el(
          'button',
          {
            class: `ef-btn${pickLocationMode ? ' active' : ''}`,
            onClick: () => {
              pickLocationMode = !pickLocationMode;
              renderLocCard();
              renderMapTopOverlay();
            },
          },
          [pickLocationMode ? 'Cancel Pick' : 'Pick on Map'],
        ),
      ]),
    );

    locCard.appendChild(
      el('div', { class: 'an-row' }, [
        latIn,
        lonIn,
        el(
          'button',
          {
            class: 'ef-btn primary',
            onClick: () => {
              const la = parseFloat(latIn.value);
              const lo = parseFloat(lonIn.value);
              if (!Number.isFinite(la) || !Number.isFinite(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
                showToast('Invalid coordinates');
                return;
              }
              saveLocation(la, lo, true);
            },
          },
          ['Save'],
        ),
      ]),
    );
  }

  function renderEstCard() {
    estCard.innerHTML = '';
    const estCheck = el('input', {
      type: 'checkbox',
      checked: autoEst,
      style: 'accent-color:var(--ef-accent)',
      onChange: (ev: any) => {
        autoEst = Boolean(ev.target.checked);
        writeBool(LS_AUTO_EST, autoEst);
        recomputeEstimation();
      },
    });

    estCard.appendChild(
      el('div', { class: 'ef-card-hd' }, [
        el('h3', {}, ['Serving Tower Estimate']),
        el('label', { style: 'display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;color:var(--ef-muted)' }, [
          estCheck,
          'Auto',
        ]),
      ]),
    );

    if (!pinCache) {
      estCard.appendChild(el('div', { class: 'an-sub' }, ['Download the Anatel DB above to estimate serving towers.']));
      return;
    }
    if (!userLoc) {
      estCard.appendChild(el('div', { class: 'an-sub' }, ['Set your location to estimate the serving tower.']));
      return;
    }
    if (!estimatedTowers.length) {
      estCard.appendChild(el('div', { class: 'an-sub' }, ['No candidate towers found within range.']));
      return;
    }

    const list = el('div', { style: 'display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto' });
    estimatedTowers.slice(0, 8).forEach((tw, idx) => {
      const col = entityColorHex(tw.entity);
      const confCls = tw.confidence === 'high' ? 'good' : tw.confidence === 'medium' ? 'nr' : 'warn';
      list.appendChild(
        el(
          'div',
          {
            class: `an-est-item${idx === 0 ? ' top' : ''}`,
            onClick: () => {
              openStationsByIds([tw.station_id], 15.2);
            },
          },
          [
            el('div', { class: 'an-row an-between' }, [
              el('div', { class: 'an-row', style: 'gap:6px' }, [
                el('span', { style: `width:9px;height:9px;border-radius:50%;background:${col}` }),
                el('strong', { style: 'font-size:12.5px' }, [`${tw.entity} ${siteDisplayId(tw)}`]),
              ]),
              el('span', { class: `ef-chip ${idx === 0 ? confCls : 'muted'}` }, [`${tw.probability_pct}%`]),
            ]),
            el('div', { class: 'an-sub an-mono' }, [
              `${tw.distance_km} km · Brg ${Math.round(tw.bearing_from_user)}°${tw.ta_err_m != null ? ` · ΔTA ${tw.ta_err_m >= 0 ? '+' : ''}${tw.ta_err_m}m` : ''}`,
            ]),
            tw.reasons?.length
              ? el('div', { class: 'an-sub' }, [tw.reasons.join(' · ')])
              : null,
          ],
        ),
      );
    });
    estCard.appendChild(list);
  }

  // Initialize MapLibre (Google Maps-style two-finger pan on touch/mobile so single-finger scrolls the page)
  const coarseMq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
  const isTouchMobile = Boolean(coarseMq ? coarseMq.matches : 'ontouchstart' in window);
  map = new maplibregl.Map({
    container: mapCanvas,
    style: resolveMapStyle(mapStyleMode, isDark),
    center: [-46.6333, -23.5505],
    zoom: 4.5,
    cooperativeGestures: isTouchMobile,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
  map.addControl(new maplibregl.FullscreenControl(), 'top-right');
  const onPointerChange = (ev: MediaQueryListEvent) => {
    if (!map) return;
    if (ev.matches) map.cooperativeGestures.enable();
    else map.cooperativeGestures.disable();
  };
  coarseMq?.addEventListener?.('change', onPointerChange);
  window.setTimeout(() => map?.resize(), 120);

  map.on('style.load', () => {
    styleReady = true;
    if (map) ensureMapLayers(map);
    renderViewport();
  });

  map.on('moveend', () => renderViewport());

  map.on('zoom', () => {
    if (!map || !styleReady) return;
    const sel = getSelectedSite();
    if (sel && selectedTech) {
      const secSrc = map.getSource(SRC_SECTORS) as maplibregl.GeoJSONSource | undefined;
      secSrc?.setData(buildFocusedSectorsGeoJson(sel, selectedTech, map.getZoom()));
    }
  });

  map.on('click', (ev) => {
    if (!map) return;
    if (pickLocationMode) {
      saveLocation(ev.lngLat.lat, ev.lngLat.lng, false);
      return;
    }
    const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
      [ev.point.x - 14, ev.point.y - 14],
      [ev.point.x + 14, ev.point.y + 14],
    ];
    const pinHits = map.queryRenderedFeatures(bbox, {
      layers: ['an-point-pins', 'an-points'].filter((id) => Boolean(map?.getLayer(id))),
    });
    if (pinHits.length) {
      const ids = Array.from(
        new Set(pinHits.map((f) => Number(f.properties?.id)).filter((id) => Number.isFinite(id) && id > 0)),
      );
      if (ids.length) {
        openStationsByIds(ids);
        return;
      }
    }
    const clusterHits = map.queryRenderedFeatures(bbox, {
      layers: ['an-clusters'].filter((id) => Boolean(map?.getLayer(id))),
    });
    if (clusterHits.length) {
      const geom = clusterHits[0].geometry as GeoJSON.Point;
      if (geom?.coordinates) {
        map.flyTo({
          center: [geom.coordinates[0], geom.coordinates[1]],
          zoom: Math.min(15, map.getZoom() + 2.4),
          duration: 500,
        });
      }
      return;
    }
    closeSiteCard();
  });

  map.on('contextmenu', (ev) => {
    saveLocation(ev.lngLat.lat, ev.lngLat.lng, false);
  });

  const setPointer = (on: boolean) => () => {
    if (map) map.getCanvas().style.cursor = on ? 'pointer' : '';
  };
  ['an-point-pins', 'an-points', 'an-clusters'].forEach((layer) => {
    map?.on('mouseenter', layer, setPointer(true));
    map?.on('mouseleave', layer, setPointer(false));
  });

  // Initial render
  renderHeaderBar();
  renderFilterBar();
  renderMapTopOverlay();
  renderRfCard();
  renderLocCard();
  renderEstCard();

  // Load local IndexedDB + saved UCI location + live telemetry + on-demand DIAG
  async function bootstrap() {
    const [local, prefs, conn] = await Promise.all([
      loadLocalAnatelState().catch(() => ({ meta: null, pinCache: null })),
      bridge.getPrefs().catch(() => ({ lat: null, lon: null })),
      bridge.getConnStatus().catch(() => null),
    ]);
    if (destroyed) return;

    if (local.meta && local.pinCache) {
      localMeta = local.meta;
      pinCache = local.pinCache;
    }
    if (prefs.lat != null && prefs.lon != null && Number.isFinite(prefs.lat) && Number.isFinite(prefs.lon)) {
      userLoc = { lat: prefs.lat, lon: prefs.lon };
      if (!hasAutoZoomed && map) {
        hasAutoZoomed = true;
        map.flyTo({ center: [userLoc.lon, userLoc.lat], zoom: 13.8, duration: 650 });
      }
    }
    connData = conn;

    // Acquire or inspect Efira DIAG daemon (respects Diagnostics manual/boot override!)
    if (autoDiag) {
      const d = await bridge.anatelAcquire().catch(() => null);
      if (!destroyed && d) {
        diagData = d;
        ownedByAnatel = Boolean(d.owned_by_anatel);
      }
    } else {
      const d = await bridge.anatelHeartbeat().catch(() => null);
      if (!destroyed && d) diagData = d;
    }

    renderHeaderBar();
    renderRfCard();
    renderLocCard();
    renderViewport();
    await recomputeEstimation();

    // Poll every 4 seconds while tab is visible
    pollTimer = window.setInterval(async () => {
      if (destroyed || document.visibilityState === 'hidden') return;
      const [c, d] = await Promise.all([
        bridge.getConnStatus().catch(() => connData),
        bridge.anatelHeartbeat().catch(() => diagData),
      ]);
      if (destroyed) return;
      connData = c;
      diagData = d;
      if (d?.user_controlled) ownedByAnatel = false;
      renderRfCard();
      updateOverlays();
      await recomputeEstimation();
    }, 4000);
  }

  const onPageHide = () => {
    if (ownedByAnatel) {
      ownedByAnatel = false;
      bridge.anatelRelease().catch(() => {});
    }
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);

  bootstrap();

  return () => {
    destroyed = true;
    stopAnimation();
    coarseMq?.removeEventListener?.('change', onPointerChange);
    document.body.classList.remove('gx3000-anatel-wide');
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onPageHide);
    if (pollTimer != null) window.clearInterval(pollTimer);
    if (toastTimer != null) window.clearTimeout(toastTimer);
    toastEl?.remove();
    if (ownedByAnatel) {
      ownedByAnatel = false;
      bridge.anatelRelease().catch(() => {});
    }
    map?.remove();
    map = null;
  };
}
