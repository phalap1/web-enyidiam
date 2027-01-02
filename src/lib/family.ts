// Build-time Astro wrapper around src/data/family.json + pure family-core.ts layout.
import type { ImageMetadata } from 'astro';
import data from '../data/family.json';
import { portraits } from '../data/gallery';
import {
  ROOT,
  NODE_W,
  NODE_H,
  displayName,
  fullName,
  initials,
  years,
  linkWord,
  childrenOfList,
  spousesOfList,
  parentsOfList,
  linkedFromList,
  computeLayout,
  computeBranches,
  type Person,
  type Marriage,
} from './family-core';

export {
  ROOT,
  NODE_W,
  NODE_H,
  displayName,
  fullName,
  initials,
  years,
  linkWord,
  type Person,
  type Marriage,
};

export const people = data.people as Person[];
export const marriages = data.marriages as Marriage[];
export const byId = new Map(people.map((p) => [p.id, p]));

const photoFiles = import.meta.glob<{ default: ImageMetadata }>('../assets/family/*.{jpg,jpeg,png,webp}', { eager: true });
export function photoOf(p: Person): ImageMetadata | undefined {
  if (p.photo) {
    const hit = Object.entries(photoFiles).find(([k]) => k.endsWith(`/${p.photo}`));
    if (hit) return hit[1].default;
  }
  return p.id === ROOT ? portraits.face : undefined;
}

export const childrenOf = (id: string) => childrenOfList(people, id);
export const spousesOf = (id: string) => spousesOfList(byId, marriages, id);
export const parentsOf = (p: Person) => parentsOfList(byId, p);
export const linkedFrom = (id: string) => linkedFromList(people, id);
export const layout = () => computeLayout(people, marriages);
export const branches = () => computeBranches(people, marriages);
