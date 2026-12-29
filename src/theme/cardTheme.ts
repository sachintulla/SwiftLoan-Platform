/**
 * Colours of the novio credit-card offer and the referral screens (card banner, pop-up, card screen,
 * Refer and earn, My referrals, My rewards). These screens are dark, an approved exception to the app's
 * light design tokens, so their colours live here and nowhere else. Values are the design mock-ups' own.
 */
export const card = {
  // Grounds
  ground: '#041A1C',
  groundAlt: '#041F21',
  groundGlow: '#0A4A4C',
  night: '#0A0B12',
  bannerFrom: '#0E5A5C',
  bannerMid: '#0B1C1D',
  bannerTo: '#0B0B0D',
  popupMid: '#062A2C',
  scrim: 'rgba(2,19,20,0.78)',

  // Accents
  gold: '#F5C563',
  goldInk: '#3A2600',
  goldSoft: 'rgba(245,197,99,0.14)',
  goldPill: 'rgba(245,197,99,0.16)',
  goldLine: 'rgba(245,197,99,0.55)',
  goldLineSoft: 'rgba(245,197,99,0.35)',
  goldDash: 'rgba(245,197,99,0.7)',
  goldBox: 'rgba(245,197,99,0.10)',
  mint: '#2FB183',
  mintInk: '#03201F',
  mintSoft: '#7FE3C4',
  mintLogo: '#5FE0B5',
  mintChip: 'rgba(47,177,131,0.16)',
  mintChipLine: 'rgba(47,177,131,0.5)',
  mintPill: 'rgba(47,177,131,0.20)',
  mintLineSoft: 'rgba(127,227,196,0.5)',

  // Text
  white: '#FFFFFF',
  pale: '#EAFBF6',
  soft: '#BFEDE2',
  faint: '#9CC9C4',
  cream: '#EDE6D8',
  lilac: '#D9D3F5',
  dim: '#B7CCCA',
  dimStrong: '#D5E0DF',

  // Surfaces
  tile: 'rgba(255,255,255,0.06)',
  tileSoft: 'rgba(255,255,255,0.05)',
  tileStrong: 'rgba(255,255,255,0.10)',
  tileLine: 'rgba(127,227,196,0.22)',
  hair: 'rgba(255,255,255,0.10)',
  track: 'rgba(255,255,255,0.16)',
  ringOff: 'rgba(255,255,255,0.25)',
  circleOff: '#1B3335',
  closeBtn: 'rgba(255,255,255,0.16)',
  inputLine: 'rgba(127,227,196,0.4)',

  // Status pills
  bluePill: 'rgba(74,163,255,0.18)',
  blueText: '#9AD8FF',
  redPill: 'rgba(238,74,47,0.20)',
  redText: '#FFA79A',
  red: '#EE4A2F',
  greyPill: 'rgba(255,255,255,0.10)',

  // Sections of the card screen
  premiumFrom: '#3A2C12',
  premiumTo: '#1E170B',
  scoreFrom: '#2A1F5C',
  scoreTo: '#120E2A',
  fdFrom: '#0E6A6C',
  fdTo: '#083E40',
  brandFrom: '#083E40',
  brandTo: '#079FA0',
  loungeFrom: '#9B2C8F', loungeTo: '#5E1A66',
  flightFrom: '#9A4A1E', flightTo: '#5E2A10',
  fuelFrom: '#1F6E8C', fuelTo: '#12445A',
  iconLilac: '#B9A8FF',
  iconCoral: '#FF9A8A',
  iconSky: '#8FD3FF',

  // Gold coin
  coinLight: '#FFF1BF',
  coinDark: '#C98A1B',
  coinInk: '#6B4300',

  // The card artwork
  cardBgFrom: '#38383A',
  cardBgTo: '#28282A',
  cardBack: '#2C2C2E',
  cardStripe: '#0E0E10',
  cardPanel: '#E9E9EC',
  cardBackText: '#FFD23F',
  chipFrom: '#FBEA9A',
  chipTo: '#D9B13C',
  chipLine: '#B8902A',
  rupayOrange: '#F47B20',
  rupayGreen: '#2FA84F',
  flame: ['#FFE23A', '#F7982B', '#EE4A2F', '#F58A2A', '#FFDC3A'],
  logoFlame: ['#FFD23A', '#F26A2B', '#EE4A2F', '#FFDC3A'],
} as const;

/** True under Jest: every looping animation on these screens is skipped there (a faked clock would spin). */
export const CARD_UNDER_JEST =
  typeof process !== 'undefined' && !!(process as { env?: Record<string, string | undefined> }).env?.JEST_WORKER_ID;
