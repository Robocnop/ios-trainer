import { describe, expect, it } from 'vitest';
import { avatarUrl } from '../src/cloud/api';

const u = { id: '564871522750300160', avatar: 'abc' };
const sizeOf = (url: string) => Number(new URL(url).searchParams.get('size'));

describe('avatarUrl', () => {
  it('arrondit la taille à la puissance de 2 supérieure acceptée par Discord', () => {
    expect(sizeOf(avatarUrl(u, 112))).toBe(128);
    expect(sizeOf(avatarUrl(u, 64))).toBe(64);
    expect(sizeOf(avatarUrl(u, 5))).toBe(16);
    expect(sizeOf(avatarUrl(u, 9000))).toBe(4096);
  });

  it('utilise l’avatar par défaut sans avatar personnalisé', () => {
    expect(avatarUrl({ id: u.id, avatar: null })).toMatch(/\/embed\/avatars\/\d\.png$/);
  });
});
