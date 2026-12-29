import { TurboModuleRegistry } from 'react-native';

/**
 * Copy text with the clipboard that still ships inside React Native itself (there is no clipboard package
 * in this app). It is read straight from the module registry: React Native's own `Clipboard` export warns
 * on every use. Absent (Jest, or a future React Native without it) = `canCopy()` is false and the Copy
 * button is not drawn; sharing still works.
 */
interface NativeClipboard { setString?: (text: string) => void }
const native = (): NativeClipboard | null => {
  try {
    return (TurboModuleRegistry.get('Clipboard') as NativeClipboard | null) ?? null;
  } catch {
    return null;
  }
};

export const canCopy = (): boolean => typeof native()?.setString === 'function';

export function copyText(text: string): boolean {
  const mod = native();
  if (typeof mod?.setString !== 'function') return false;
  try {
    mod.setString(text);
    return true;
  } catch {
    return false;
  }
}
