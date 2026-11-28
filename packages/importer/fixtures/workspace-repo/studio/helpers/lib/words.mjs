export function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

export const bannedWords = ['synergy', 'leverage', 'game-changer'];
