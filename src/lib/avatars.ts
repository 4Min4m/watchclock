/**
 * Preset avatar pool. We store only the KEY (e.g. "noir") in
 * profiles.avatar_url as `preset:noir`. This avoids hardcoding external image
 * URLs that can break, keeps avatars license-clean (all original SVG), and
 * lets us restyle the whole set in one place. renderAvatar() maps a stored
 * value back to an inline SVG data URI or element.
 */
export interface AvatarPreset {
  key: string;
  label: string;
  gradient: [string, string];
  glyph: string; // single emoji-free SVG path label; we draw a themed glyph
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { key: "noir",    label: "Noir",       gradient: ["#2b2b2b", "#0d0d0d"], glyph: "hat" },
  { key: "scifi",   label: "Sci-Fi",     gradient: ["#1e3a5f", "#0a1929"], glyph: "planet" },
  { key: "anime",   label: "Anime",      gradient: ["#7b2d5e", "#2d0e26"], glyph: "spark" },
  { key: "sitcom",  label: "Sitcom",     gradient: ["#c8873a", "#7a4e1c"], glyph: "smile" },
  { key: "western", label: "Western",    gradient: ["#a5541f", "#4a2410"], glyph: "star" },
  { key: "horror",  label: "Horror",     gradient: ["#3a1414", "#120404"], glyph: "moon" },
  { key: "fantasy", label: "Fantasy",    gradient: ["#3d2b6d", "#160f2e"], glyph: "crown" },
  { key: "crime",   label: "Crime",      gradient: ["#1f3d3a", "#0a1a18"], glyph: "badge" },
  { key: "romance", label: "Romance",    gradient: ["#8a2b4a", "#3a0f1f"], glyph: "heart" },
  { key: "docu",    label: "Documentary",gradient: ["#4a4a4a", "#1a1a1a"], glyph: "lens" },
];

// Minimal themed glyph paths (24x24 viewbox), stroked in the foreground color.
const GLYPHS: Record<string, string> = {
  hat:    "M4 15h16M6 15c0-4 2-7 6-7s6 3 6 7",
  planet: "M12 4a8 8 0 100 16 8 8 0 000-16zM3 12c6-3 12-3 18 0",
  spark:  "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  smile:  "M8 10h.01M16 10h.01M8 15c1.5 1.5 6.5 1.5 8 0",
  star:   "M12 4l2.4 5 5.6.5-4 3.8 1 5.7L12 16l-5 3 1-5.7-4-3.8 5.6-.5z",
  moon:   "M16 12a5 5 0 11-5-5 4 4 0 005 5z",
  crown:  "M4 16l1-8 4 4 3-6 3 6 4-4 1 8z",
  badge:  "M12 3l7 3v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z",
  heart:  "M12 20s-7-4.3-7-9a4 4 0 017-2.5A4 4 0 0119 11c0 4.7-7 9-7 9z",
  lens:   "M12 7a5 5 0 100 10 5 5 0 000-10zM12 3v2M12 19v2M3 12h2M19 12h2",
};

/** Build an inline SVG string for a preset. */
export function presetSvg(preset: AvatarPreset, size = 96): string {
  const [c1, c2] = preset.gradient;
  const path = GLYPHS[preset.glyph] ?? GLYPHS.star;
  const gid = `g-${preset.key}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 96 96">
    <defs><radialGradient id="${gid}" cx="35%" cy="30%" r="80%">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </radialGradient></defs>
    <rect width="96" height="96" rx="20" fill="url(#${gid})"/>
    <g transform="translate(36 36) scale(1)" fill="none"
       stroke="#e8c98a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
       opacity="0.92"><path d="${path}"/></g>
  </svg>`;
}

/** Turn a preset into a data URI usable as an <img src>. */
export function presetDataUri(preset: AvatarPreset): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(presetSvg(preset))}`;
}

/**
 * Resolve whatever is stored in profiles.avatar_url to a usable src:
 *   - "preset:noir"  -> that preset's data URI
 *   - "https://..."  -> passed through (future real uploads)
 *   - null/unknown   -> null (caller shows initials fallback)
 */
export function resolveAvatar(stored?: string | null): string | null {
  if (!stored) return null;
  if (stored.startsWith("preset:")) {
    const key = stored.slice(7);
    const p = AVATAR_PRESETS.find((a) => a.key === key);
    return p ? presetDataUri(p) : null;
  }
  if (stored.startsWith("http")) return stored;
  return null;
}