import React from 'react';
import { getSourceAttribution } from '../lib/addressAttribution';

export default function AddressAttribution({ source, retrievedAt }) {
  if (!retrievedAt) return null;
  const date = new Date(retrievedAt);
  if (Number.isNaN(date.getTime())) return null;
  const sourceAttribution = getSourceAttribution(source);
  return (
    <span className="mt-1 block text-xs font-normal text-slate-500">
      <a href="https://www.digitransit.fi/en/" target="_blank" rel="noreferrer">© Digitransit</a>
      {' · haettu '}{date.toLocaleString('fi-FI')}
      {' · '}{sourceAttribution.kind === 'osm'
        ? <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors (ODbL)</a>
        : sourceAttribution.label}
    </span>
  );
}
