// Regenerates data/sample-inventory.csv. The tyres are real product lines but the
// prices and stock levels are invented for demonstration only.
import fs from 'node:fs';
import { toCsv } from '../server/import.js';
import { normalizeTyre } from '../server/inventory.js';

// brand, price factor, [model, type, vehicle, tier factor, sizes group, run-flat?]
const RANGE = [
  ['Michelin', 1.3, [['Primacy 4 ST', 'Touring', 'Sedan', 1.0, 'car'], ['Pilot Sport 4', 'Performance', 'Sedan', 1.35, 'sport'], ['Pilot Sport 5', 'Performance', 'Sedan', 1.5, 'sport'], ['Energy XM2+', 'Touring', 'Hatchback', 0.85, 'small'], ['LTX Force', 'All-Terrain', 'SUV', 1.1, 'suv'], ['Latitude Sport 3', 'Highway Terrain', 'SUV', 1.3, 'suvsport']]],
  ['Bridgestone', 1.15, [['Turanza T005', 'Touring', 'Sedan', 1.05, 'car'], ['Potenza S007A', 'Performance', 'Sedan', 1.4, 'sport'], ['Ecopia EP150', 'Touring', 'Hatchback', 0.85, 'small'], ['Dueler A/T 001', 'All-Terrain', 'SUV', 1.1, 'suv'], ['Alenza 001', 'Highway Terrain', 'SUV', 1.2, 'suvsport'], ['Turanza T005 RFT', 'Touring', 'Sedan', 1.5, 'rft', true]]],
  ['Continental', 1.2, [['UltraContact UC6', 'Touring', 'Sedan', 1.0, 'car'], ['MaxContact MC6', 'Performance', 'Sedan', 1.3, 'sport'], ['ComfortContact CC6', 'Touring', 'Hatchback', 0.85, 'small'], ['CrossContact AX6', 'All-Terrain', 'SUV', 1.15, 'suv'], ['ContiSportContact 5 SSR', 'Performance', 'Sedan', 1.6, 'rft', true]]],
  ['Pirelli', 1.35, [['Cinturato P7', 'Touring', 'Sedan', 1.1, 'car'], ['P Zero', 'Performance', 'Sedan', 1.6, 'sport'], ['Scorpion Verde', 'Highway Terrain', 'SUV', 1.25, 'suvsport'], ['Scorpion All Terrain Plus', 'All-Terrain', 'SUV', 1.3, 'suv'], ['P Zero Run Flat', 'Performance', 'Sedan', 1.8, 'rft', true]]],
  ['Yokohama', 1.05, [['BluEarth-GT AE51', 'Touring', 'Sedan', 1.0, 'car'], ['Advan Sport V105', 'Performance', 'Sedan', 1.35, 'sport'], ['Earth-1 E400', 'Touring', 'Hatchback', 0.85, 'small'], ['Geolandar A/T G015', 'All-Terrain', 'SUV', 1.1, 'suv'], ['Geolandar M/T G003', 'Mud-Terrain', '4x4', 1.35, 'offroad']]],
  ['Goodyear', 1.05, [['Assurance TripleMax 2', 'Touring', 'Sedan', 0.95, 'car'], ['Eagle F1 Asymmetric 5', 'Performance', 'Sedan', 1.35, 'sport'], ['Assurance Duraplus 2', 'Touring', 'Hatchback', 0.8, 'small'], ['Wrangler AT SilentTrac', 'All-Terrain', 'SUV', 1.1, 'suv']]],
  ['Apollo', 0.8, [['Alnac 4G', 'Touring', 'Sedan', 0.95, 'car'], ['Aspire 4G+', 'Performance', 'Sedan', 1.2, 'sport'], ['Amazer 4G Life', 'Touring', 'Hatchback', 0.8, 'small'], ['Apterra AT2', 'All-Terrain', 'SUV', 1.05, 'suv'], ['Apterra HT2', 'Highway Terrain', 'SUV', 1.0, 'suv']]],
  ['MRF', 0.8, [['ZLX', 'Touring', 'Hatchback', 0.8, 'small'], ['Perfinza CLX1', 'Performance', 'Sedan', 1.2, 'sport'], ['Wanderer Street', 'Highway Terrain', 'SUV', 1.0, 'suv'], ['Wanderer A/T', 'All-Terrain', 'SUV', 1.05, 'suv'], ['ZVTV', 'Touring', 'Sedan', 0.9, 'car']]],
  ['CEAT', 0.75, [['SecuraDrive', 'Touring', 'Sedan', 0.95, 'car'], ['SportDrive', 'Performance', 'Sedan', 1.2, 'sport'], ['Milaze X3', 'Touring', 'Hatchback', 0.8, 'small'], ['Czar A/T', 'All-Terrain', 'SUV', 1.05, 'suv'], ['CrossDrive AT', 'All-Terrain', '4x4', 1.1, 'offroad']]],
  ['JK Tyre', 0.72, [['UX Royale', 'Touring', 'Sedan', 0.95, 'car'], ['Taximax', 'Touring', 'Hatchback', 0.75, 'small'], ['Ranger A/T', 'All-Terrain', 'SUV', 1.05, 'suv'], ['Ranger X-AT', 'All-Terrain', '4x4', 1.1, 'offroad'], ['Levitas Ultra', 'Performance', 'Sedan', 1.3, 'sport']]],
];

// size, load index, speed rating
const SIZES = {
  small: [['155/80 R13', 79, 'T'], ['165/80 R14', 85, 'T'], ['175/65 R14', 82, 'T'], ['185/65 R15', 88, 'H'], ['185/60 R15', 84, 'H'], ['195/55 R16', 87, 'V']],
  car: [['185/65 R15', 88, 'H'], ['195/65 R15', 91, 'V'], ['195/55 R16', 87, 'V'], ['205/55 R16', 91, 'V'], ['205/60 R16', 92, 'V'], ['215/60 R16', 95, 'V'], ['215/55 R17', 94, 'W'], ['225/50 R17', 94, 'W']],
  sport: [['205/55 R16', 91, 'W'], ['225/45 R17', 94, 'Y'], ['225/50 R17', 98, 'Y'], ['235/45 R18', 98, 'Y'], ['245/40 R18', 97, 'Y'], ['245/45 R19', 102, 'Y'], ['255/35 R19', 96, 'Y']],
  rft: [['225/50 R17', 94, 'W'], ['225/45 R18', 91, 'W'], ['245/45 R18', 100, 'Y'], ['245/40 R19', 98, 'Y'], ['275/40 R20', 106, 'Y']],
  suv: [['205/65 R16', 95, 'H'], ['215/65 R16', 98, 'H'], ['215/60 R17', 96, 'H'], ['235/65 R17', 108, 'H'], ['235/60 R18', 107, 'V'], ['265/65 R17', 112, 'S'], ['265/60 R18', 110, 'H']],
  suvsport: [['235/60 R18', 107, 'W'], ['235/55 R19', 105, 'W'], ['255/55 R19', 111, 'Y'], ['255/50 R20', 109, 'Y'], ['275/45 R20', 110, 'Y'], ['285/45 R21', 113, 'Y']],
  offroad: [['235/75 R15', 109, 'S'], ['245/75 R16', 120, 'S'], ['265/70 R16', 112, 'S'], ['265/65 R17', 112, 'S'], ['285/70 R17', 121, 'Q']],
};

// Small deterministic generator so the sample file is reproducible.
let seed = 20261201;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const tyres = [];
for (const [brand, brandFactor, models] of RANGE) {
  for (const [model, type, vehicleType, tier, group, runFlat = false] of models) {
    for (const [size, loadIndex, speedRating] of SIZES[group]) {
      if (rand() < 0.3) continue; // not every model is stocked in every size
      const [, width, , rim] = /(\d+)\/(\d+) R(\d+)/.exec(size).map(Number);
      const base = 2200 + (width - 145) * 38 + (rim - 13) * 950;
      const mrp = Math.round((base * brandFactor * tier) / 50) * 50;
      const price = Math.round((mrp * (1 - [0, 0.05, 0.08, 0.1, 0.12, 0.15][Math.floor(rand() * 6)])) / 10) * 10;
      const stock = rand() < 0.15 ? 0 : Math.floor(rand() * 24) + 1;
      const { tyre, errors } = normalizeTyre({ brand, model, size: `${size} ${loadIndex}${speedRating}`, type, vehicleType, runFlat, mrp, price, stock });
      if (errors.length) throw new Error(JSON.stringify(errors));
      tyres.push(tyre);
    }
  }
}
fs.writeFileSync(new URL('../data/sample-inventory.csv', import.meta.url), toCsv(tyres));
console.log(`Wrote ${tyres.length} sample tyres`);
