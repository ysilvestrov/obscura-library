// STATS-001: where an opening came from, reduced to a short label. The query and the Referer
// are written by strangers, so only values of a strict shape are kept; nothing else of the
// request goes any further.

export interface Label {
  source: string;
  campaign: string;
}

/** `utm` — a labelled link; `ref` — another site; `site` — this site; `other` — a label or host that is not kept. */
export type Via = 'utm' | 'ref' | 'site' | 'direct' | 'other';

export interface Origin extends Label {
  via: Via;
}

const SOURCE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const CAMPAIGN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const HOST = /^[a-z0-9.-]{1,64}$/;

const unlabelled = (via: Via): Origin => ({ via, source: '', campaign: '' });

/** A counter's origin when its own cannot be kept. */
export const OTHER: Origin = unlabelled('other');

const normalize = (value: string | undefined) => (value ?? '').trim().toLowerCase();

function parseUrl(value: string | undefined): URL | null {
  return value !== undefined && URL.canParse(value) ? new URL(value) : null;
}

/**
 * The first that applies: a non-blank utm_source (with utm_campaign), a Referer of this site,
 * a Referer of another http(s) site, direct. A campaign without a source is ignored.
 */
export function readOrigin(
  q: { source?: string | undefined; campaign?: string | undefined },
  referer: string | undefined,
  siteOrigin: string,
): Origin {
  const source = normalize(q.source);
  if (source !== '') {
    if (!SOURCE.test(source)) return OTHER;
    const campaign = normalize(q.campaign);
    return { via: 'utm', source, campaign: CAMPAIGN.test(campaign) ? campaign : '' };
  }
  const from = parseUrl(referer);
  if (from === null || (from.protocol !== 'https:' && from.protocol !== 'http:')) return unlabelled('direct');
  if (from.origin === siteOrigin) return unlabelled('site');
  const host = from.hostname.toLowerCase().replace(/^www\./, '');
  return HOST.test(host) ? { via: 'ref', source: host, campaign: '' } : OTHER;
}

/** The label as a query string for the next links, or '' without one. Its characters need no escaping. */
export function labelQuery(o: Origin): string {
  if (o.via !== 'utm') return '';
  return `?utm_source=${o.source}${o.campaign === '' ? '' : `&utm_campaign=${o.campaign}`}`;
}
