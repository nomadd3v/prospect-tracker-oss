/**
 * KMZ (Google Earth) export for database records with GPS coordinates.
 */

import JSZip from "jszip";
import type { DbRecord, DbPriority } from "../types/prospect";
import { exportFile, type ExportResult } from "./exportFile";

const PRIORITY_COLORS: Record<DbPriority, { hex: string; label: string }> = {
  fire: { hex: "ff0000ff", label: "Fire" },
  hot: { hex: "ff0088ff", label: "Hot" },
  warm: { hex: "ff00ccff", label: "Warm" },
  cold: { hex: "ffff8800", label: "Cold" },
  dead: { hex: "ff888888", label: "Dead" },
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function placemark(r: DbRecord): string {
  const phone = r.verifiedPhone || r.scrapedPhone;
  const email = r.verifiedEmail || r.scrapedEmail;
  const contact = r.verifiedContactName || r.scrapedContactName;
  const desc = [
    r.address && `Address: ${esc(r.address)}`,
    phone && `Phone: ${esc(phone)}`,
    email && `Email: ${esc(email)}`,
    r.website && `Website: ${esc(r.website)}`,
    contact && `Contact: ${esc(contact)}`,
    r.rating > 0 && `Rating: ${r.rating} (${r.reviews} reviews)`,
    `Score: ${r.score} | Priority: ${r.priority}`,
    r.status && `Status: ${r.status}`,
    r.notes && `Notes: ${esc(r.notes)}`,
  ]
    .filter(Boolean)
    .join("\n");

  return `
    <Placemark>
      <name>${esc(r.businessName)}</name>
      <description><![CDATA[${desc}]]></description>
      <styleUrl>#style_${r.priority}</styleUrl>
      <Point><coordinates>${r.lng},${r.lat},0</coordinates></Point>
    </Placemark>`;
}

function buildKml(records: DbRecord[]): string {
  const withCoords = records.filter((r) => r.lat !== 0 && r.lng !== 0);
  const grouped = new Map<DbPriority, DbRecord[]>();
  for (const r of withCoords) {
    const arr = grouped.get(r.priority) ?? [];
    arr.push(r);
    grouped.set(r.priority, arr);
  }

  const styles = Object.entries(PRIORITY_COLORS)
    .map(
      ([key, { hex }]) => `
    <Style id="style_${key}">
      <IconStyle>
        <color>${hex}</color>
        <scale>1.0</scale>
        <Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon>
      </IconStyle>
    </Style>`,
    )
    .join("\n");

  const folders = Object.entries(PRIORITY_COLORS)
    .map(([key, { label }]) => {
      const recs = grouped.get(key as DbPriority) ?? [];
      if (recs.length === 0) return "";
      return `
    <Folder>
      <name>${label} (${recs.length})</name>
      ${recs.map(placemark).join("\n")}
    </Folder>`;
    })
    .filter(Boolean)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>Prospect Database Export</name>
  <description>Exported ${withCoords.length} records with coordinates</description>
  ${styles}
  ${folders}
</Document>
</kml>`;
}

/**
 * Generate and download a KMZ file from database records.
 */
export async function exportKmz(
  records: DbRecord[],
  filename = "prospects.kmz",
): Promise<ExportResult & { count: number }> {
  const kml = buildKml(records);
  const withCoords = records.filter((r) => r.lat !== 0 && r.lng !== 0);

  const zip = new JSZip();
  zip.file("doc.kml", kml);
  const blob = await zip.generateAsync({ type: "blob" });

  const result = await exportFile(filename, blob, "application/vnd.google-earth.kmz");
  return { ...result, count: withCoords.length };
}
