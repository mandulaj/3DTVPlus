// Pure route planner colour scales and GPX export serialization (split out of planner.ts for clarity & unit testing).

export type Point = [lng: number, lat: number];

/** Slope classes (rise over run) and their colours: blue downhill, green flat, red uphill. */
export const GRADES: [upTo: number, colour: string][] = [
  [-0.28, '#123a85'],
  [-0.18, '#2563c9'],
  [-0.1, '#5e9bea'],
  [-0.04, '#a9c8f5'],
  [0.04, '#3fbf5a'],
  [0.1, '#f7a58f'],
  [0.18, '#ee6a4d'],
  [0.28, '#d32f2f'],
  [Infinity, '#8e0f1f'],
];
export const gradeColour = (slope: number) => GRADES.find(([upTo]) => slope < upTo)![1];

/** Terrain steepness classes as on avalanche terrain maps (degrees), and their colours. */
export const ANGLES: [upTo: number, colour: string, label: string][] = [
  [30, '#cdd5dc', '<30°'],
  [35, '#ffe14d', '30–35°'],
  [40, '#ff9800', '35–40°'],
  [45, '#f44336', '40–45°'],
  [Infinity, '#9c27b0', '>45°'],
];
export const angleColour = (degrees: number) => ANGLES.find(([upTo]) => degrees < upTo)![1];

/** Speed classes relative to the track's typical moving speed, slow to fast. */
export const SPEEDS: [upTo: number, colour: string, label: string][] = [
  [0.5, '#2563c9', 'much slower'],
  [0.8, '#5e9bea', 'slower'],
  [1.25, '#3fbf5a', 'typical'],
  [1.7, '#f59b2b', 'faster'],
  [Infinity, '#d32f2f', 'much faster'],
];

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

export function buildGpx(
  name: string,
  coords: Point[],
  options: { terrain?: number[]; recordedEle?: (number | null)[] | null; recordedTime?: (number | null)[] | null } = {},
): string {
  const useRecorded = Boolean(options.recordedEle || options.recordedTime);
  const points = useRecorded
    ? coords
        .map((c, i) => {
          const z = options.recordedEle?.[i];
          const t = options.recordedTime?.[i];
          return `      <trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}">${z != null ? `<ele>${z.toFixed(1)}</ele>` : ''}${t != null ? `<time>${new Date(t).toISOString()}</time>` : ''}</trkpt>`;
        })
        .join('\n')
    : coords
        .map((c, i) => `      <trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}">${options.terrain?.length ? `<ele>${options.terrain[i].toFixed(1)}</ele>` : ''}</trkpt>`)
        .join('\n');
  const safeName = escapeXml(name);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="3D Terrain Viewer" xmlns="http://www.topografix.com/GPX/1/1">\n` +
    `  <metadata><name>${safeName}</name></metadata>\n  <trk>\n    <name>${safeName}</name>\n    <trkseg>\n${points}\n    </trkseg>\n  </trk>\n</gpx>\n`
  );
}
