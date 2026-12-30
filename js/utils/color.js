// 3-bit-per-channel color packing and simulated LED appearance.

const BG = [220, 220, 220];  // RGB of unlit cell, used for blending
const POWER = 0.33;  // gamma; lower makes dim levels look brighter, adjust if curve does not match hardware; visuals may differ on monitor.

// Maps a 0-7 level to a gamma-curved opacity.
const toAlpha = v => Math.pow(v / 7, POWER);

// Packs 3-bit R, G, B into one integer. */
export const packColor = (r, g, b) => (r << 6) | (g << 3) | b;

// Converts an 8-bit channel to a 3-bit level.
export const eightBitTo3Bit = v8 => Math.max(0, Math.min(7, Math.round((v8 * 8 / 255) - 1)));

// Splits a packed color into brightness (0-1) and full-intensity hue, like a real LED.
const decodePacked = packed => {
    if (packed === 0) return { maxA: 0, pure: [0, 0, 0] };

    const r3 = (packed >> 6) & 7;
    const g3 = (packed >> 3) & 7;
    const b3 = packed & 7;

    const aR = toAlpha(r3), aG = toAlpha(g3), aB = toAlpha(b3);
    const maxA = Math.max(aR, aG, aB, 0);
    if (maxA === 0) return { maxA: 0, pure: [0, 0, 0] };

    const pure = [
        Math.round((aR * 255) / maxA),
        Math.round((aG * 255) / maxA),
        Math.round((aB * 255) / maxA)
    ];
    return { maxA, pure };
};

// CSS color of a lit cell, blended with the unlit background.
export const getDisplayColorFromPacked = packed => {
    const { maxA, pure } = decodePacked(packed);
    if (maxA === 0) return `rgb(${BG[0]},${BG[1]},${BG[2]})`;

    const finalR = Math.round(pure[0] * maxA + BG[0] * (1 - maxA));
    const finalG = Math.round(pure[1] * maxA + BG[1] * (1 - maxA));
    const finalB = Math.round(pure[2] * maxA + BG[2] * (1 - maxA));
    return `rgb(${finalR},${finalG},${finalB})`;
};

// Same color as #rrggbb, for the color picker.
export const getDisplayColorHexFromPacked = packed => {
    const [r, g, b] = getDisplayColorFromPacked(packed).match(/\d+/g).map(Number);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
};

const GLOW_MIN_BLUR = 3;  // px, blur of the dimmest lit cell
const GLOW_INNER_MAX_BLUR = 10;  // px, inner halo at full brightness
const GLOW_OUTER_MAX_BLUR = 28;  // px, outer wash at full brightness
const GLOW_MAX_SPREAD = 3;  // px, bleed into neighbors at full brightness
const GLOW_RESPONSE = 1.6;  // >1 concentrates glow in brighter levels

/** Builds a two-layer box-shadow (inner halo + outer wash) that grows with brightness. */
export const getGlowFromPacked = packed => {
    if (!packed) return 'none';
    const { maxA, pure } = decodePacked(packed);
    if (maxA === 0) return 'none';

    const [r, g, b] = pure;
    const intensity = Math.pow(maxA, GLOW_RESPONSE);

    const spread = Math.round(GLOW_MAX_SPREAD * intensity * 10) / 10;
    const innerBlur = Math.round(GLOW_MIN_BLUR + (GLOW_INNER_MAX_BLUR - GLOW_MIN_BLUR) * intensity);
    const outerBlur = Math.round(GLOW_MIN_BLUR + (GLOW_OUTER_MAX_BLUR - GLOW_MIN_BLUR) * intensity);
    const innerAlpha = (0.33 + 0.33 * maxA).toFixed(2);  // inner halo opacity
    const outerAlpha = (0.33 * intensity).toFixed(2);  // outer wash opacity

    return `0 0 ${innerBlur}px ${spread}px rgba(${r}, ${g}, ${b}, ${innerAlpha}), ` +
           `0 0 ${outerBlur}px rgba(${r}, ${g}, ${b}, ${outerAlpha})`;
};
