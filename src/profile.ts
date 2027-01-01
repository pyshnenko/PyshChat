import { check, record, string } from './protocol';
import type { State } from './types';

export function initialScreen({
  profile,
  guideDone,
}: Pick<State, 'profile' | 'guideDone'>) {
  if (profile) return 'rooms';
  return guideDone ? 'name' : 'guide';
}

export function validLogin(login: string) {
  return /^[a-zA-Z0-9_]{1,32}$/.test(login);
}
export function profileFields(raw: unknown) {
  if (raw === undefined) return {};
  const p = record(raw);
  const login = string(p.login, 32);
  check(validLogin(login));
  if (p.photo === undefined) return { login };
  return { login, photo: parsePhoto(p.photo) };
}
export function parsePhoto(raw: unknown) {
  const value = string(raw, 12000);
  check(value.length % 4 === 0 && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value));
  return value;
}
