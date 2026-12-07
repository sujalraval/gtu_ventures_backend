/**
 * The colour a programme is tagged with.
 *
 * Why a token rather than a hex value
 * -----------------------------------
 * A colour picker that accepts any value is an administrator choosing the
 * text colour drawn on it as well, which they are not being asked about and
 * mostly get wrong: mid-tone fills leave label text at two or three to one,
 * well under the four and a half the brief asks for. A token names a pair that
 * has been checked once, and the screens only have to agree on the name.
 *
 * It also keeps the value out of a `style` attribute. `colorCode` arrives in
 * the request body and `updateScheme` spreads the body into Prisma, so an
 * unvalidated string here would be a client-supplied value rendered into
 * markup. A token from a fixed list cannot be.
 *
 * Why every programme has one without an administrator choosing
 * ------------------------------------------------------------
 * The column is nullable and nothing was backfilled, so on the day this ships
 * every existing programme has no colour. Rather than draw them all grey until
 * somebody visits Program Master, a programme with no choice recorded gets a
 * stable colour derived from its id - the same colour on every screen, every
 * time, because the derivation is a pure function of the id. Recording a
 * choice overrides it.
 *
 * The effective colour is resolved HERE, on the server, and sent to the
 * screens already decided. Two implementations of this hash would be two
 * answers to "what colour is SSIP", and the first time they disagreed the
 * dashboard's bar and the queue's tag would be different colours for the same
 * programme.
 */

import { BadRequestError } from '../../common/utils/apiError';

/**
 * The palette, in the order a picker should offer it.
 *
 * Twelve, because a reviewer distinguishing programmes at a glance can hold
 * about that many apart, and because each has to stay distinct from the
 * others at the size of a table cell. Adding one here is the only change
 * needed - the column stores a token, so no migration follows.
 */
export const SCHEME_COLOR_TOKENS = [
  'slate',
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'violet',
  'pink',
] as const;

export type SchemeColorToken = (typeof SCHEME_COLOR_TOKENS)[number];

export const isSchemeColorToken = (value: unknown): value is SchemeColorToken =>
  typeof value === 'string' && (SCHEME_COLOR_TOKENS as readonly string[]).includes(value);

/**
 * FNV-1a, so the derived colour is stable across processes and deployments.
 *
 * Not `Math.random`, obviously, and not an index into a list of programmes
 * either: that would reshuffle every colour the moment a programme was added
 * or archived.
 */
const hash = (value: string): number => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // >>> 0 rather than Math.abs: imul can return the full signed range, and
  // -2147483648 has no positive counterpart, so Math.abs would hand back a
  // negative index for one input in four billion.
  return h >>> 0;
};

/**
 * The colour to draw a programme in: the recorded choice, or a stable
 * derivation from its id when there is none.
 *
 * An unrecognised stored value is treated as no choice rather than passed
 * through, so a token removed from the palette - or a row edited by hand -
 * degrades to a working colour instead of an unstyled tag.
 */
export function effectiveSchemeColor(
  schemeId: string,
  colorCode?: string | null,
): SchemeColorToken {
  if (isSchemeColorToken(colorCode)) return colorCode;
  return SCHEME_COLOR_TOKENS[hash(schemeId || '') % SCHEME_COLOR_TOKENS.length];
}

/**
 * A `colorCode` from a request body, ready to store.
 *
 * Returns null for anything empty, which is how an administrator clears a
 * choice and goes back to the derived colour. Throws for a value that is
 * neither empty nor a token, rather than silently storing something the
 * screens will ignore - a picker that appears to save and does not is worse
 * than one that refuses.
 */
export function normaliseSchemeColor(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (isSchemeColorToken(value)) return value;
  // A 400 rather than a 500: the value came from a request, and the message
  // names the choices so the caller can correct it.
  throw new BadRequestError(
    `colorCode must be one of: ${SCHEME_COLOR_TOKENS.join(', ')} (or empty for an automatic colour).`,
  );
}
