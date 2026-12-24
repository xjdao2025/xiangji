import { Hono } from "hono";
import { OFFICIAL_NODES } from "../data/official-nodes.js";
import { getEnv } from "../lib/env.js";

interface GeoCandidate {
  name: string;
  address: string;
  city: string;
  region: string;
  lat: number;
  lng: number;
  source: "coord" | "node" | "amap" | "arcgis";
}

function parseDirectCoordinate(input: string): { lat: number; lng: number; isGcj02: boolean } | null {
  const s = input.trim();
  const amapParam = s.match(/(?:position|location|lnglat)=([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i);
  if (amapParam) {
    const lng = Number(amapParam[1]);
    const lat = Number(amapParam[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng, isGcj02: true };
    }
  }
  const qqParam = s.match(/(?:coord:|center=)([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)/i);
  if (qqParam) {
    const lat = Number(qqParam[1]);
    const lng = Number(qqParam[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng, isGcj02: true };
    }
  }
  const plain = s.match(/^([+-]?\d{1,3}\.\d+)\s*[,，\s]\s*([+-]?\d{1,3}\.\d+)$/);
  if (plain) {
    const a = Number(plain[1]);
    const b = Number(plain[2]);
    if (a >= 15 && a <= 55 && b >= 70 && b <= 138) {
      return { lat: a, lng: b, isGcj02: false };
    }
    if (b >= 15 && b <= 55 && a >= 70 && a <= 138) {
      return { lat: b, lng: a, isGcj02: false };
    }
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
      return { lat: a, lng: b, isGcj02: false };
    }
  }
  return null;
}

function gcj02ToWgs84(lng: number, lat: number): { lng: number; lat: number } {
  const PI = Math.PI;
  const a = 6378245.0;
  const ee = 0.006693421622965943;
  const transformLat = (x: number, y: number) => {
    let ret =
      -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x: number, y: number) => {
    let ret =
      300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
    return ret;
  };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * PI);
  return { lng: +(lng - dLng).toFixed(6), lat: +(lat - dLat).toFixed(6) };
}

export const geocodeRoutes = new Hono();

geocodeRoutes.get("/api/geocode", async (c) => {
  c.header("Cache-Control", "no-store");
  const q = (c.req.query("q") || "").trim().slice(0, 260);
  if (!q) {
    return c.json({ query: "", results: [] });
  }

  const results: GeoCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: GeoCandidate) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
    const key = `${item.name}|${item.lat.toFixed(3)},${item.lng.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  const direct = parseDirectCoordinate(q);
  if (direct) {
    const coords = direct.isGcj02 ? gcj02ToWgs84(direct.lng, direct.lat) : { lat: direct.lat, lng: direct.lng };
    pushUnique({
      name: `坐标定位 (${coords.lat.toFixed(4)}°N, ${coords.lng.toFixed(4)}°E)`,
      address: q,
      city: "",
      region: "",
      lat: +coords.lat.toFixed(6),
      lng: +coords.lng.toFixed(6),
      source: "coord",
    });
    return c.json({ query: q, results });
  }

  const lower = q.toLowerCase();
  for (const n of OFFICIAL_NODES) {
    const hay = `${n.name} ${n.shortName} ${n.province} ${n.city}`.toLowerCase();
    if (hay.includes(lower)) {
      pushUnique({
        name: n.name,
        address: `${n.province}${n.city}`,
        city: n.city,
        region: n.province,
        lat: n.lat,
        lng: n.lng,
        source: "node",
      });
    }
  }

  const amapKey = getEnv().amapWebKey;
  if (amapKey) {
    try {
      const url = `https://restapi.amap.com/v3/assistant/inputtips?key=${encodeURIComponent(amapKey)}&keywords=${encodeURIComponent(q)}&datatype=poi`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(4500) });
      const data = (await resp.json()) as {
        tips?: Array<{ name?: string; district?: string; address?: string; location?: string }>;
      };
      if (resp.ok && Array.isArray(data.tips)) {
        for (const tip of data.tips.slice(0, 6)) {
          if (typeof tip.location === "string" && tip.location.includes(",")) {
            const [gLng, gLat] = tip.location.split(",").map(Number);
            if (Number.isFinite(gLng) && Number.isFinite(gLat)) {
              const wgs = gcj02ToWgs84(gLng, gLat);
              pushUnique({
                name: String(tip.name || q),
                address:
                  `${tip.district || ""}${typeof tip.address === "string" ? tip.address : ""}` ||
                  String(tip.name || q),
                city: String(tip.district || ""),
                region: "",
                lat: wgs.lat,
                lng: wgs.lng,
                source: "amap",
              });
            }
          }
        }
      }
    } catch {
      // Upstream timeout falls through to ArcGIS geocoder
    }
  }

  if (results.length < 5) {
    try {
      const arcUrl =
        `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates` +
        `?SingleLine=${encodeURIComponent(q)}&countryCode=CHN&outFields=Match_addr,Place_addr,City,Region&maxLocations=6&f=pjson`;
      const resp = await fetch(arcUrl, { signal: AbortSignal.timeout(5000) });
      const data = (await resp.json()) as {
        candidates?: Array<{
          address?: string;
          score?: number;
          location?: { x?: number; y?: number };
          attributes?: { Place_addr?: string; City?: string; Region?: string };
        }>;
      };
      if (resp.ok && Array.isArray(data.candidates)) {
        for (const cand of data.candidates) {
          const lat = Number(cand.location?.y);
          const lng = Number(cand.location?.x);
          if (Number.isFinite(lat) && Number.isFinite(lng) && (cand.score ?? 0) >= 55) {
            pushUnique({
              name: String(cand.address || q),
              address: String(cand.attributes?.Place_addr || cand.address || q),
              city: String(cand.attributes?.City || ""),
              region: String(cand.attributes?.Region || ""),
              lat: +lat.toFixed(6),
              lng: +lng.toFixed(6),
              source: "arcgis",
            });
          }
        }
      }
    } catch {
      // Return already matched results
    }
  }

  return c.json({
    query: q,
    results: results.slice(0, 6),
  });
});
