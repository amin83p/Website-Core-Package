'use strict';

// Extract CA.txt from https://download.geonames.org/export/dump/CA.zip then run
// node packages/school/scripts/maintenance/buildCanadianCities.js path/to/CA.txt
// GeoNames, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
// Keep the attribution in the delivery address form with these derived lists.
const fs = require('node:fs');
const path = require('node:path');
const provinces = require('../../config/canadianProvinces');

const region = { '01': 'AB', '02': 'BC', '03': 'MB', '04': 'NB', '05': 'NL', '07': 'NS',
  '08': 'ON', '09': 'PE', '10': 'QC', '11': 'SK', '12': 'YT', '13': 'NT', '14': 'NU' };
const cities = Object.fromEntries(Object.keys(provinces).map(code => [code, new Map()]));
const output = path.resolve(__dirname, '../../public/scripts/canadianCities');
const lines = require('node:readline').createInterface({ input: fs.createReadStream(process.argv[2]) });
lines.on('line', line => {
  const [, name, , , , , kind, feature, country, , area, , , , population] = line.split('\t');
  const list = cities[region[area]];
  // Exclude district codes without a community name, such as Calgary's 01f.
  if (feature === 'PPLX' && /^\d+[a-z]$/i.test(name)) return;
  if (!list || country !== 'CA' || kind !== 'P' || !/^PPL(A[234]?|C|F|G|L|S|X)?$/.test(feature)) return;
  list.set(name, Math.max(list.get(name) || 0, Number(population)));
});
lines.on('close', () => {
  fs.mkdirSync(output, { recursive: true });
  for (const [code, list] of Object.entries(cities)) {
    if (!list.size) throw new Error('Missing places in ' + code);
    const names = [...list.keys()].sort(new Intl.Collator('en-CA').compare);
    const largest = names.filter(name => list.get(name) > 0)
      .sort((a, b) => list.get(b) - list.get(a)).slice(0, 8);
    fs.writeFileSync(path.join(output, code + '.json'), JSON.stringify({ largest, names }) + '\n');
  }
});
