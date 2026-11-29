export const maxReplacementLength = 80;

export const compactWriteIn = value => typeof value === 'string' ? value.trim().replace(/\s+/g,' ') : '';
export const normalized = value => value.normalize('NFC').toLowerCase().replaceAll('’', "'");

export function validReplacement(phrase, original) {
  return phrase.length <= maxReplacementLength && /[\p{L}\p{N}]/u.test(phrase) && normalized(phrase) !== normalized(original);
}
