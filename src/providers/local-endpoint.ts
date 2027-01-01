import { parseAddress } from "./endpoint-rules.js";

/**
 * Private, loopback and link-local IPv4 ranges — a machine of the person's own
 * network — as a first octet and the range its second one may take.
 */
const PRIVATE_IPV4_RANGES: readonly (readonly [number, number, number])[] = [
  [127, 0, 255],
  [10, 0, 255],
  [172, 16, 31],
  [192, 168, 168],
  [169, 254, 254],
];

function isPrivateIpv4(host: string): boolean {
  const octets = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!octets) return false;
  const first = Number(octets[1]);
  const second = Number(octets[2]);
  return PRIVATE_IPV4_RANGES.some(
    ([octet, low, high]) => first === octet && second >= low && second <= high,
  );
}

/** Loopback, unique-local (`fc00::/7`) and link-local (`fe80::/10`) IPv6. */
const PRIVATE_IPV6 = [/^::1$/, /^f[cd][0-9a-f]{0,2}:/, /^fe[89ab][0-9a-f]?:/];

/** Names that only ever resolve to this machine or its own network. */
const LOCAL_HOSTS = new Set(["host.docker.internal", "0.0.0.0"]);
const LOCAL_SUFFIXES = [".localhost", ".local", ".lan", ".home.arpa", ".fritz.box"];

function isLocalName(host: string): boolean {
  // `localhost`, or `nas`: no address of the internet is a single word.
  if (/^[^.:]+$/.test(host)) return true;
  return LOCAL_HOSTS.has(host) || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Whether a base URL points at hardware the person controls: this machine or
 * the local network. A public host is a hosted gateway, whatever it serves.
 */
export function isLocalEndpoint(baseUrl: string): boolean {
  const hostname = parseAddress(baseUrl.trim())?.hostname;
  if (hostname === undefined) return false;
  const host = hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  return isLocalName(host) || isPrivateIpv4(host) || PRIVATE_IPV6.some((range) => range.test(host));
}
