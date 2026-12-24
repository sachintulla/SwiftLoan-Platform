import { createContext, useContext, useEffect, useId, useRef } from 'react';
import { registerRenderedTarget } from './actionRegistry';

/**
 * Makes a labelled <Pressable> reachable by the voice agent wherever it is drawn on a screen.
 *
 * screenGraph.ts reads the elements a screen hands to <Screen>, so it cannot see a button drawn INSIDE a child
 * component: the rows of My tickets, Help's "Call us", the loan cards, the Cancel of a pop-up. The agent answered
 * "not found" for all of them. This is the fallback for those: the app-wide Pressable wrapper
 * (feedback/installPressableFx.ts) registers each labelled button here, and actionRegistry adds it only when nothing
 * else on the screen already goes by that name.
 *
 * ONLY inside a <Screen> (its provider sets the context to true). The confirmation sheet, the call widget and the tab
 * bar are drawn outside it and must stay out: the agent must never be able to press "Allow" on its own request.
 * <VoiceHidden> turns it off again for what it wraps.
 */
export const VoiceReachable = createContext(false);

export function useRenderedTarget(
  screen: string,
  label: string | undefined,
  onPress: ((e?: any) => unknown) | undefined,
  disabled: boolean,
): void {
  const reachable = useContext(VoiceReachable);
  const id = useId();
  // Read at tap time: the handler is a new closure on every render, and re-registering each time would be noise.
  const latest = useRef(onPress);
  latest.current = onPress;
  useEffect(() => {
    if (!reachable || !label || !screen) return undefined;
    return registerRenderedTarget(screen, `rendered:${id}`, {
      kind: 'button',
      label,
      disabled,
      onTap: () => { latest.current?.(); },
    });
  }, [reachable, screen, label, disabled, id]);
}
