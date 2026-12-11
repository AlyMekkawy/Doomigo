/** A country's flag emoji from its 2-letter code: each letter maps to a regional indicator symbol. */
export const flagEmoji = (countryCode: string): string =>
  String.fromCodePoint(...[...countryCode.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
