/**
 * Confirmation handshake (structural, not just a prompt rule).
 *
 * A gated action (apply to a lender, log out, verify PAN, submit a ticket, send the code…) must never run on the model's
 * say-so alone: `user_confirmed:true` is only a flag the model sets. Live testing showed it pressing "Apply now" with
 * user_confirmed:true on the visitor's FIRST sentence, creating a lender application.
 * So the press only goes through when the conversation has the shape of a real confirmation:
 *   visitor spoke  →  the assistant spoke (the question)  →  the visitor spoke again (the answer)
 * judged from the microphone (visitor sound frames) and the assistant's speaking turns, and each question can unlock one
 * action only. The model cannot skip the question; it never has to ask twice when it did ask.
 */
const SPOKE_FRAMES = 3; // fewer frames with sound than this is a click or a breath, not speech
const SAME_ACTION_MS = 60_000;

export function createConfirmHandshake(soundFrames: () => number, now: () => number = Date.now) {
  let turnsEnded = 0;
  let soundAtEnd = 0; // visitor sound frames when the assistant last stopped speaking
  let soundBeforeQuestion = 0; // ...and when its turn before this one ended
  let lastTurn = 0; // the assistant turn whose question already unlocked an action
  let lastKey = ''; // which action that was, and when: its own follow-up press (a confirm dialog) needs no new question
  let lastAt = 0;
  return {
    /** The assistant stopped speaking. */
    agentTurnEnded() {
      const sound = soundFrames();
      turnsEnded++;
      // A question can arrive in several bursts of audio with a pause between them. With nothing from the visitor in
      // between it is still one turn; counting it as two lost "the visitor spoke before the question" and refused a real yes.
      if (sound - soundAtEnd >= SPOKE_FRAMES) soundBeforeQuestion = soundAtEnd;
      soundAtEnd = sound;
    },
    /** A new call: the microphone's frame count starts again from zero. */
    reset() {
      turnsEnded = soundAtEnd = soundBeforeQuestion = lastTurn = lastAt = 0;
      lastKey = '';
    },
    allow(key: string, confirmed: boolean | undefined): boolean {
      if (!confirmed) return false;
      if (key === lastKey && now() - lastAt < SAME_ACTION_MS) return true;
      const spokeBefore = soundAtEnd - soundBeforeQuestion >= SPOKE_FRAMES;
      const answered = soundFrames() - soundAtEnd >= SPOKE_FRAMES;
      if (!(turnsEnded > lastTurn && spokeBefore && answered)) return false;
      lastTurn = turnsEnded;
      lastKey = key;
      lastAt = now();
      return true;
    },
  };
}
