/**
 * Shaders GLSL ES 3.00 (WebGL2) du fond animé.
 *
 * Vertex shader : un seul triangle qui déborde de l'écran et le couvre entièrement.
 * Ses 3 sommets sont calculés depuis gl_VertexID : aucun buffer de sommets à créer.
 */
export const VERTEX_SHADER = `#version 300 es
void main() {
  // Sommets 0, 1, 2 → (-1,-1), (3,-1), (-1,3) : l'écran (-1..1) est entièrement dedans.
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * Fragment shader : calcule la couleur de chaque pixel.
 *
 * - Nappes de couleur : bruit fractal (fbm) déformé par lui-même (« domain warping ») :
 *   des formes organiques qui coulent lentement, comme une aurore ou de l'encre dans l'eau.
 * - u_time n'est pas l'heure : c'est une phase accumulée côté TypeScript, qui avance plus vite
 *   avec les médiums et à chaque coup (sans saut quand la vitesse change).
 * - Coup (u_beat, kick détecté) : zoom bref, flash de lumière, halo rose qui s'agrandit.
 * - Graves : plus de rose dans les nappes. Médiums : nappes plus tordues. Aigus : scintillements.
 * - Niveau : la palette vire au magenta quand le morceau est fort.
 * - Plafond de luminosité : jamais plus clair que le rose de l'accent, pour que le texte
 *   posé sur les surfaces en verre reste lisible même pendant un flash.
 * - Grain final : évite les « bandes » visibles dans les dégradés sombres (dithering).
 */
export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_level;
uniform float u_beat;

out vec4 outColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Bruit de valeur lissé : interpolation douce entre 4 valeurs aléatoires.
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Somme de 4 octaves de bruit : grandes formes + détails.
float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p = p * 2.03 + 17.1;
    amplitude *= 0.5;
  }
  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  // Repère centré, proportions de l'écran respectées (pas de formes étirées).
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  // Coup : léger zoom vers le centre (« respiration » au rythme du kick).
  p *= 1.0 - 0.12 * u_beat;
  float t = u_time;
  // Lente rotation de l'ensemble (un tour en ~5 min au repos) : les nappes tournent en plus de couler.
  float angle = t * 0.02;
  p = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * p;

  // Domain warping : le bruit déplace les coordonnées d'un autre bruit.
  vec2 q = vec2(fbm(p * 1.4 + vec2(0.0, t * 0.08)), fbm(p * 1.4 + vec2(5.2, -t * 0.065)));
  vec2 r = vec2(fbm(p * 1.8 + 2.5 * q + vec2(1.7, 9.2) + t * 0.1),
                fbm(p * 1.8 + 2.5 * q + vec2(8.3, 2.8) - t * 0.08));
  float f = fbm(p * 1.6 + (2.2 + 3.0 * u_mid) * r);

  // Palette : nuit violette → violet → bleu → rose de l'accent (#ff4fa3).
  vec3 night = vec3(0.035, 0.02, 0.07);
  // Morceau fort : le violet tire vers le magenta.
  vec3 violet = mix(vec3(0.36, 0.14, 0.72), vec3(0.62, 0.12, 0.62), u_level * 0.7);
  vec3 blue = vec3(0.12, 0.24, 0.62);
  vec3 pink = vec3(1.0, 0.31, 0.64);

  // Au repos aussi, les nappes violettes, bleues et roses restent bien visibles.
  vec3 color = mix(night, violet, smoothstep(0.2, 0.8, f));
  color = mix(color, blue, smoothstep(0.35, 0.85, q.y) * 0.5);
  color = mix(color, pink, smoothstep(0.5 - 0.25 * u_bass, 0.95, f * (0.95 + 0.55 * u_bass)) * (0.55 + 0.45 * u_bass));

  // Halo depuis le bas de l'écran : plus grand avec les graves, gros flash à chaque coup.
  float glow = exp(-(3.2 - 1.6 * u_bass - 0.8 * u_beat) * length(vec2(p.x * 0.6, uv.y + 0.15)));
  color += pink * glow * (0.08 + 0.4 * u_bass + 0.6 * u_beat);

  // Scintillement des aigus : rares points fins qui changent ~30 fois par seconde,
  // seulement dans les nappes claires (pas de « neige » sur les zones sombres).
  // Plus d'aigus = points plus nombreux (exposant plus faible).
  float sparkle = pow(hash(floor(gl_FragCoord.xy) + floor(t * 30.0)), mix(140.0, 30.0, u_treble));
  color += vec3(1.0, 0.85, 0.95) * sparkle * (0.3 + 1.5 * u_treble) * smoothstep(0.4, 0.8, f);

  // Luminosité générale (niveau), léger flash au coup (l'essentiel est dans le halo), vignette.
  color *= (1.05 + 0.4 * u_level) * (1.0 + 0.35 * u_beat);
  color *= mix(0.7, 1.0, smoothstep(1.25, 0.2, length(p)));

  // Plafond : luminosité ≤ celle du rose de l'accent (0,2126 R + 0,7152 V + 0,0722 B ≈ 0,48).
  // La teinte est conservée, seule l'intensité est réduite.
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color *= min(1.0, 0.48 / max(luma, 1e-4));

  // Grain de ±1 niveau sur 255 : casse les bandes de couleur des dégradés très sombres.
  color += (hash(gl_FragCoord.xy + fract(t)) - 0.5) * (2.0 / 255.0);

  outColor = vec4(color, 1.0);
}
`;
