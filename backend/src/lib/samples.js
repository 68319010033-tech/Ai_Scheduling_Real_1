import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../../data');

export const SAMPLE_CATALOG = [
  {
    id: 'small',
    name: 'Small Competition Dataset (Clean)',
    filename: 'timetable_dataset_small.xlsx',
    sizeTier: 'small',
    isDirtySample: false,
    description: 'Clean small vocational dataset (13 teachers, 6 rooms, 4 groups, 31 sections, 115 students)',
  },
  {
    id: 'small_dirty',
    name: 'Small Competition Dataset (Dirty — Auto-Clean Demo)',
    filename: 'timetable_dataset_small_DIRTY.xlsx',
    sizeTier: 'small',
    isDirtySample: true,
    description:
      'Intentionally corrupted copy of small dataset (text-typed numbers, duplicate teacher/unavailability, English day name, missing room capacity, negative group size, orphan teacher FK, impossible section student count & block pattern) — ideal for testing web auto-clean!',
  },
  {
    id: 'medium',
    name: 'Medium Competition Dataset (Clean)',
    filename: 'timetable_dataset_medium.xlsx',
    sizeTier: 'medium',
    isDirtySample: false,
    description: 'Clean medium vocational dataset (27 teachers, 15 rooms, 16 groups, 125 sections, 492 students)',
  },
  {
    id: 'large',
    name: 'Large Competition Dataset (Clean)',
    filename: 'timetable_dataset_large.xlsx',
    sizeTier: 'large',
    isDirtySample: false,
    description: 'Clean large vocational dataset (71 teachers, 40 rooms, 48 groups, 376 sections, 1,495 students)',
  },
];

export function getSampleMeta(sampleId) {
  const key = String(sampleId || '').trim().toLowerCase();
  const sample = SAMPLE_CATALOG.find((s) => s.id === key);
  if (!sample) {
    throw new AppError(404, 'SAMPLE_NOT_FOUND', `Unknown sampleId "${sampleId}"`, {
      availableSamples: SAMPLE_CATALOG.map((s) => s.id),
    });
  }
  return sample;
}

export async function readSampleBuffer(sampleId) {
  const meta = getSampleMeta(sampleId);
  const fullPath = path.join(DATA_DIR, meta.filename);
  try {
    const buffer = await fs.readFile(fullPath);
    return { meta, buffer };
  } catch {
    throw new AppError(404, 'SAMPLE_FILE_MISSING', `Sample file "${meta.filename}" is not available on disk`);
  }
}
