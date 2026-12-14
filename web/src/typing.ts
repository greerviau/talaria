export function typingHints() {
  // Android Chrome suppresses keyboard suggestions when autocomplete is off.
  // Let the phone keyboard handle corrections without a second spelling menu.
  return globalThis.matchMedia?.('(pointer: coarse)').matches
    ? { spellCheck: false }
    : { autoComplete: 'off' }
}
