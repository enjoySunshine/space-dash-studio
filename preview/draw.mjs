import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// The preview lays out one line: an em space, then an em dash. The space has
// no outline, but its advance still moves the pen, so the dash starts at the
// space's advance rather than at the line's edge. Advances come from the
// font's metrics and outlines from the glyph paths; neither is derived from
// the other.
const SPACE = 0x2003; // EM SPACE
const DASH = 0x2014; // EM DASH

async function loadFontkit() {
  try {
    return await import('fontkit');
  } catch (err) {
    // The package is built into dist/, which a clean checkout does not have.
    // Build it the way `npm test` does, then try once more.
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;

    execFileSync('npx', ['rolldown', '-c'], {
      cwd: new URL('..', import.meta.url),
      stdio: 'inherit',
    });

    return await import('fontkit');
  }
}

// Places each glyph at the pen position its own advance leads to, and finds
// the ink from its outline. A blank glyph has no ink, but it still has an
// advance: the pen moves over it, so the next glyph does not start at the
// line's edge.
function place(run) {
  let pen = 0;
  let ink = null;

  const glyphs = run.glyphs.map((glyph, index) => {
    const position = run.positions[index];
    const box = glyph.bbox;
    const commands = glyph.path.commands.length;
    const contours = glyph.path.commands.filter(
      (command) => command.command === 'moveTo',
    ).length;

    let glyphInk = null;
    if (commands > 0) {
      glyphInk = {
        minX: pen + box.minX,
        minY: box.minY,
        maxX: pen + box.maxX,
        maxY: box.maxY,
      };
      ink = ink
        ? {
            minX: Math.min(ink.minX, glyphInk.minX),
            minY: Math.min(ink.minY, glyphInk.minY),
            maxX: Math.max(ink.maxX, glyphInk.maxX),
            maxY: Math.max(ink.maxY, glyphInk.maxY),
          }
        : glyphInk;
    }

    const placed = {
      id: glyph.id,
      name: glyph.name,
      codePoint: glyph.codePoints[0],
      origin: pen,
      advance: position.xAdvance,
      commands,
      contours,
      ink: glyphInk,
      path: glyph.path.toSVG(),
    };

    pen += position.xAdvance;
    return placed;
  });

  return { glyphs, advance: pen, ink };
}

// Checks every number the preview stands on. The blank's advance is not the
// dash's ink width: 1966 - 82 is 1884, and the blank advances by 2048
// whether or not its outline is empty.
function check(label, placed, expected) {
  const actual = {
    advance: placed.advance,
    glyphs: placed.glyphs.map(
      ({ id, name, codePoint, origin, advance, commands, contours, ink }) => ({
        name,
        codePoint,
        origin,
        advance,
        commands,
        contours,
        ink,
      }),
    ),
  };

  const got = JSON.stringify(actual, null, 2);
  const want = JSON.stringify(expected, null, 2);
  if (got !== want) {
    throw new Error(
      `${label} does not measure as expected\nwant ${want}\ngot  ${got}`,
    );
  }
}

function render(label, placed, { deliverable }) {
  const { advance, ink } = placed;
  if (!ink) {
    throw new Error(`${label} has no ink to draw`);
  }

  // The line's box starts at its own edge, 0, so a leading blank stays part
  // of the picture rather than being trimmed away. Vertically it is the
  // ink's own extent: the blank has no height, and that must not flatten the
  // dash.
  const minY = ink.minY;
  const maxY = ink.maxY;
  const height = Math.max(1, maxY - minY);
  const width = Math.max(1, advance);

  const groups = placed.glyphs
    .map((glyph) => {
      const attrs = [
        `class="glyph"`,
        `data-glyph="${glyph.name}"`,
        `data-origin="${glyph.origin}"`,
        `data-advance="${glyph.advance}"`,
        `data-contours="${glyph.contours}"`,
        `transform="translate(${glyph.origin} 0)"`,
      ].join(' ');

      // A blank keeps its group and its advance, but gets no path: nothing
      // is drawn to stand in for the advance it still has.
      if (glyph.commands === 0) {
        return `<g ${attrs}></g>`;
      }

      return `<g ${attrs}><path d="${glyph.path}" transform="scale(1 -1)" fill="#f4f1ea"/></g>`;
    })
    .join('\n  ');

  const metadata = {
    deliverable,
    line: {
      advance,
      ink,
      glyphs: placed.glyphs.map(({ name, origin, advance, contours, ink }) => ({
        name,
        origin,
        advance,
        contours,
        ink,
      })),
    },
  };

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-maxY} ${width} ${height}" width="960" height="${Math.round((960 * height) / width)}">
  <metadata>${JSON.stringify(metadata)}</metadata>
  <rect x="0" y="${-maxY}" width="${width}" height="${height}" fill="#111"/>
  ${groups}
</svg>
`;

  return svg;
}

const fontkit = await loadFontkit();
const font = fontkit.openSync(
  new URL('../test/data/OpenSans/OpenSans-Regular.ttf', import.meta.url),
);

// The delivered line: the em space still advances, so the em dash starts at
// 2048, its ink runs from 2130 to 4014, and the line ends at 4096.
const line = place(font.layout(String.fromCodePoint(SPACE, DASH)));
check('the delivered line', line, {
  advance: 4096,
  glyphs: [
    {
      name: 'uni2003',
      codePoint: SPACE,
      origin: 0,
      advance: 2048,
      commands: 0,
      contours: 0,
      ink: null,
    },
    {
      name: 'emdash',
      codePoint: DASH,
      origin: 2048,
      advance: 2048,
      commands: 5,
      contours: 1,
      ink: { minX: 2130, minY: 473, maxX: 4014, maxY: 625 },
    },
  ],
});

// The control: the space dropped, so the dash starts at 0 and the line ends
// at 2048, with its ink from 82. This is what the line must not look like.
const control = place(font.layout(String.fromCodePoint(DASH)));
check('the control', control, {
  advance: 2048,
  glyphs: [
    {
      name: 'emdash',
      codePoint: DASH,
      origin: 0,
      advance: 2048,
      commands: 5,
      contours: 1,
      ink: { minX: 82, minY: 473, maxX: 1966, maxY: 625 },
    },
  ],
});

// Both are drawn by the same placement code. What differs is the space's
// advance: with it, the dash starts at 2048; without it, at 0.
for (const [name, placed, deliverable] of [
  ['out.svg', line, true],
  ['control.svg', control, false],
]) {
  const svg = render(name, placed, { deliverable });
  fs.writeFileSync(new URL(`./${name}`, import.meta.url), svg);
}

console.log(
  `wrote preview/out.svg: line ends ${line.advance}, dash starts ${
    line.glyphs[1].origin
  }, ink ${line.ink.minX}..${line.ink.maxX}`,
);
console.log(
  `wrote preview/control.svg (not delivered): line ends ${control.advance}, dash starts ${control.glyphs[0].origin}, ink ${control.ink.minX}..${control.ink.maxX}`,
);
