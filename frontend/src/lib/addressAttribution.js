export function getSourceAttribution(source) {
  const value = typeof source === 'string' ? source.trim() : '';
  if (!value) return { kind: 'unknown', label: 'Lähdetieto ei saatavilla' };
  if (['osm', 'openstreetmap'].includes(value.toLowerCase())) {
    return { kind: 'osm', label: 'OpenStreetMap' };
  }
  return { kind: 'other', label: `Lähde: ${value}` };
}
