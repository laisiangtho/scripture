/**
 * A member as a picture: theirs when the provider gave one, their initial
 * otherwise. Used by the ribbon, the phone's tab bar and the account page,
 * so it lives in the shell rather than with the account feature.
 */
import { h } from './dom.js';

/** @param {{ name: string, avatar_url?: string | null }} member */
export function avatar(member, className = 'avatar') {
  if (member.avatar_url) return h('img', { class: className, src: member.avatar_url, alt: '', referrerpolicy: 'no-referrer' });
  return h('span', { class: `${className} is-initial`, 'aria-hidden': 'true' }, initialOf(member.name));
}

/** The first letter of the name, as the script writes it. */
export function initialOf(name) {
  const text = String(name ?? '').trim();
  if (!text) return '?';
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const first = segmenter ? segmenter.segment(text)[Symbol.iterator]().next().value?.segment : text[0];
  return (first ?? text[0]).toLocaleUpperCase();
}
