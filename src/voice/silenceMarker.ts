/**
 * Placeholder text for an agent turn with nothing to say: "(No speech)", "<no speech>{pause}", "[silence]", "Stop speech".
 * The model has been heard SAYING these aloud. Matched only as the whole line (optional wrapper, the words, optional
 * wrapper), so a real sentence that merely begins with "Silence" or "Stop speaking" is not cut.
 * The website has the same rule in website-next/src/lib/silenceMarker.ts: keep the two word lists identical.
 */
const WORDS =
  'no[\\s_-]*speech|silence|silent|pause|quiet|stop[\\s_-]*(?:speech|speaking|talking)|(?:say|saying)[\\s_-]*nothing|(?:stay|staying|remain|remaining)[\\s_-]*(?:silent|quiet)';
const WHOLE_LINE = new RegExp(
  `^[\\s(<\\[{*_"']*(?:${WORDS})(?:[\\s)>\\]}*_.…,"'-]*(?:${WORDS}))*[\\s)>\\]}*_.…!"'-]*$`,
  'i',
);
/** A tagged marker with something after it ("<no speech> …"), or a stray "{pause}". */
const TAGGED = /^[\s(<[{*_]*no[\s_-]*speech\b|\{\s*pause\s*\}/i;

/** The model's own tool traffic read aloud: "response:fill_field{applied:65,000,…}" (heard on a live website call). */
const TOOL_ECHO = /^\s*(?:response|call|tool[\s_-]?(?:call|response|code|outputs?))\s*:\s*[\w.:]+\s*[({]/i;

export const isSilenceMarker = (text: string): boolean => WHOLE_LINE.test(text) || TAGGED.test(text) || TOOL_ECHO.test(text);
