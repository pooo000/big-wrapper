// Draws the "big wrapper" print for the foil wrapper as a UV texture (used by render-logo.py).
// UV layout: u runs along the bar, v around it; the top face is centered at v = 0.25.
import sharp from "sharp";
const S = 2048;
const cx = S / 2;
const cy = S * 0.25; // after the vertical flip below this lands on v = 0.25 (Blender v goes up)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">
  <!-- v is squeezed on the top face, so the type is pre-squashed vertically to read with normal proportions -->
  <g transform="translate(${cx} ${cy}) scale(1 0.6)">
    <text x="0" y="0" text-anchor="middle" dominant-baseline="central"
          font-family="Inter Display" font-weight="900" font-size="200" letter-spacing="-4" fill="#000">big wrapper</text>
  </g>
</svg>`;
// Viewed from above, v grows toward -y, so mirror vertically to read the right way up.
await sharp(Buffer.from(svg)).flip().png().toFile(process.argv[2] ?? "build/label.png");
console.log("ok");
