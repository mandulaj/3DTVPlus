// Region-aware deep-links to niche steep-skiing & user condition-report portals.
// Respects Terms of Service of closed/proprietary sites while giving 1-click peak/area lookups.

export interface ConditionLink {
  label: string;
  region: string;
  href: string;
}

/** Returns relevant condition-report & steep-route deep-links for the clicked coordinate and optional place name. */
export function conditionLinksFor(lng: number, lat: number, placeName?: string): ConditionLink[] {
  const q = encodeURIComponent((placeName ?? '').trim());
  const links: ConditionLink[] = [];

  // Mont Blanc massif: La Chamoniarde Fil info & conditions
  if (lng >= 6.6 && lng <= 7.2 && lat >= 45.65 && lat <= 46.1) {
    links.push({ label: 'La Chamoniarde Fil info', region: 'Mont Blanc', href: 'https://www.chamoniarde.com/montagne/fil-info' });
  }

  // French & Western Alps: Skitour.fr, Bivouak.net, Data-Avalanche
  if (lng >= 5.0 && lng <= 7.8 && lat >= 43.9 && lat <= 46.6) {
    links.push({
      label: 'Skitour.fr',
      region: 'FR Alps',
      href: q ? `https://www.google.com/search?q=site:skitour.fr+${q}` : 'https://skitour.fr/sorties/',
    });
    links.push({
      label: 'Bivouak.net',
      region: 'FR Alps',
      href: q ? `https://www.google.com/search?q=site:bivouak.net+${q}` : 'https://www.bivouak.net/topos/liste_des_sorties.php?id_sport=65535',
    });
  }

  // Italian & Swiss-Italian Alps: On-Ice.it, TheTop.it
  if (lng >= 6.6 && lng <= 13.9 && lat >= 44.0 && lat <= 47.1) {
    links.push({
      label: 'On-Ice.it',
      region: 'IT/CH Steep',
      href: q ? `https://www.google.com/search?q=site:on-ice.it+${q}` : 'http://www.on-ice.it/onice/onice_home.php',
    });
    links.push({
      label: 'TheTop.it',
      region: 'IT Alps',
      href: q ? `https://www.google.com/search?q=site:thetop.it+${q}` : 'https://forum.thetop.it/',
    });
  }

  // Austria & Bavaria (DACH): Gipfeltreffen.at, Tourentipp.com, PowderGuide
  if (lng >= 9.4 && lng <= 16.6 && lat >= 46.3 && lat <= 48.3) {
    links.push({
      label: 'Gipfeltreffen.at',
      region: 'AT/E. Alps',
      href: q
        ? `https://www.gipfeltreffen.at/search?searchJSON=${encodeURIComponent(JSON.stringify({ keywords: placeName?.trim() }))}`
        : 'https://www.gipfeltreffen.at/forum/gipfeltreffen/toureninfo-verh%C3%A4ltnisse/skitouren',
    });
    links.push({
      label: 'Tourentipp.com',
      region: 'DE/AT',
      href: 'https://www.tourentipp.com/de/forum/board/16-tourenverh%C3%A4ltnisse/',
    });
    links.push({
      label: 'PowderGuide',
      region: 'Alps',
      href: 'https://www.powderguide.com/en/conditions.html',
    });
  }

  // Alps-wide technical / alpine climbing conditions: UKClimbing
  if (lng >= 5.0 && lng <= 16.6 && lat >= 43.9 && lat <= 48.3) {
    links.push({
      label: 'UKClimbing Alpine',
      region: 'Alps',
      href: q ? `https://www.ukclimbing.com/general/search.php?q=${q}` : 'https://www.ukclimbing.com/logbook/conditions/alpine/',
    });
  }

  // North America: PowderProject
  if (lng >= -170 && lng <= -50 && lat >= 25 && lat <= 72) {
    links.push({
      label: 'PowderProject',
      region: 'N. America',
      href: q ? `https://www.powderproject.com/search?q=${q}` : 'https://www.powderproject.com/directory',
    });
  }

  return links;
}
