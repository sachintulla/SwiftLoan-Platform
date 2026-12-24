/**
 * What the model writes when it has nothing to say: "(No speech)", "<no speech>{pause}", "[silence]", "Stop speech".
 * It has been heard SAYING these aloud. Matched only when they are the WHOLE line, so a real sentence that merely
 * contains such a word ("Stop speaking to that lender…") is never cut. Same idea as the app's src/voice/agent.ts.
 */
const WORDS = "no[\\s_-]*speech|silence|silent|pause|quiet|stop[\\s_-]*(?:speech|speaking|talking)|(?:say|saying)[\\s_-]*nothing|(?:stay|staying|remain|remaining)[\\s_-]*(?:silent|quiet)";
const WHOLE_LINE = new RegExp(`^[\\s(<\\[{*_"']*(?:${WORDS})(?:[\\s)>\\]}*_.…,"'-]*(?:${WORDS}))*[\\s)>\\]}*_.…!"'-]*$`, 'i');
const TAGGED = /^\s*[(<[{]\s*no[\s_-]*speech\s*[)>\]}]/i;

/** The model's own tool traffic read aloud: "response:fill_field{applied:65,000,…}" (heard on a live website call). */
const TOOL_ECHO = /^\s*(?:response|call|tool[\s_-]?(?:call|response|code|outputs?))\s*:\s*[\w.:]+\s*[({]/i;

export const isSilenceMarker = (text: string): boolean => WHOLE_LINE.test(text) || TAGGED.test(text) || TOOL_ECHO.test(text);
