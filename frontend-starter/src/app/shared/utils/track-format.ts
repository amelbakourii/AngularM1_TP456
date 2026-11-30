/**
 * Affichage des informations d'une piste, partagé par « Mes pistes » et « Découvrir ».
 * Mêmes types MIME que la liste `allowed` du backend (backend/src/middleware/upload.js).
 */
export const AUDIO_FORMATS: Readonly<Record<string, string>> = {
  'audio/mpeg': 'MP3',
  'audio/wav': 'WAV',
  'audio/x-wav': 'WAV',
  'audio/ogg': 'OGG',
  'audio/mp4': 'M4A',
  'audio/x-m4a': 'M4A',
};

/** Type MIME → libellé court (audio/mpeg → MP3). */
export function formatOf(mimeType: string): string {
  return Object.hasOwn(AUDIO_FORMATS, mimeType) ? AUDIO_FORMATS[mimeType] : mimeType;
}

/** Octets → taille lisible en Ko ou Mo. */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}
