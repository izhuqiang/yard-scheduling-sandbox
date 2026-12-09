import type { Pt } from "./movement";

type Painter = {
  P: (x: number, y: number, z?: number) => Pt;
  pad: (
    x: number,
    y: number,
    w: number,
    d: number,
    z: number,
    fill: string,
    stroke?: string,
  ) => void;
  box: (
    x: number,
    y: number,
    w: number,
    d: number,
    h: number,
    top: string,
    front: string,
    side: string,
    z?: number,
  ) => void;
  poly: (points: Pt[], fill: string, stroke?: string) => void;
  line: (a: Pt, b: Pt, color: string, width?: number) => void;
  tag: (x: number, y: number, text: string, color: string) => void;
};

export function drawDistricts({ P, pad, box, poly, line, tag }: Painter) {
  function apron(x: number, y: number, w: number, d: number) {
    box(x, y, w, d, 4, "#344756", "#263746", "#1c2c39", -4);
    for (let i = 30; i < w; i += 38)
      line(P(x + i, y), P(x + i, y + d), "#405360", 0.55);
    for (let i = 25; i < d; i += 32)
      line(P(x, y + i), P(x + w, y + i), "#405360", 0.55);
  }
  function roadY(x: number, y: number, length: number) {
    pad(x, y, 25, length, 0, "#415362");
    for (let i = 5; i < length; i += 22)
      pad(x + 12, y + i, 1, 10, 0, "#9aa9b2");
  }
  function roadX(x: number, y: number, length: number) {
    pad(x, y, length, 25, 0, "#415362");
    for (let i = 5; i < length; i += 22)
      pad(x + i, y + 12, 10, 1, 0, "#9aa9b2");
  }
  function container(
    x: number,
    y: number,
    z: number,
    top: string,
    front: string,
  ) {
    box(x, y, 34, 14, 9, top, front, "#445568", z);
    for (let rib = 3; rib < 33; rib += 4)
      line(
        P(x + rib, y + 14, z + 1),
        P(x + rib, y + 14, z + 8),
        "#21313f70",
        0.65,
      );
  }

  // A continuous service loop links the warehouse entrances with the main road.
  apron(-310, -208, 1190, 377);
  roadX(-310, -142, 1190);
  roadX(-310, -4, 1190);
  for (const x of [-310, 0, 532, 856]) roadY(x, -207, 420);

  // West cold store: insulated panels, roof-mounted condensers and dock levellers.
  for (const [x, y] of [
    [-277, -105],
    [-267, 31],
  ]) {
    box(x, y, 167, 77, 27, "#aec1c5", "#7e969e", "#586f7c");
    for (let rib = 5; rib < 165; rib += 10)
      line(P(x + rib, y + 77, 2), P(x + rib, y + 77, 25), "#536e7b", 0.7);
    for (let n = 0; n < 5; n++) {
      const dx = x + 7 + n * 32;
      box(dx, y + 75, 23, 3, 16, "#718b96", "#233e50", "#48636e");
      box(dx - 1, y + 78, 25, 8, 3, "#d1ae70", "#826e50", "#695e50");
      for (const side of [0, 23]) pad(dx + side, y + 86, 1.5, 15, 0, "#dbbf86");
    }
    for (let n = 0; n < 3; n++) {
      const dx = x + 12 + n * 47;
      box(dx, y + 18, 33, 20, 5, "#94a6ac", "#71828c", "#516774", 27);
      for (const cx of [dx + 9, dx + 23]) {
        const fan = Array.from({ length: 16 }, (_, i) =>
          P(
            cx + 6 * Math.cos((i * Math.PI) / 8),
            y + 28 + 6 * Math.sin((i * Math.PI) / 8),
            32.5,
          ),
        );
        poly(fan, "#475a65");
        for (let i = 0; i < 3; i++) {
          const a = (i * 2 * Math.PI) / 3;
          line(
            P(cx, y + 28, 33),
            P(cx + 5 * Math.cos(a), y + 28 + 5 * Math.sin(a), 33),
            "#b0c2c9",
            1.5,
          );
        }
      }
    }
  }
  tag(...P(-204, -63, 44), "冷链仓储区", "#bcdee8");

  // North rack warehouses: pitched roofs, photovoltaic arrays and façade glazing.
  for (const [x, y] of [
    [85, -272],
    [312, -272],
    [545, -272],
  ]) {
    apron(x - 8, y - 8, 206, 132);
    box(x, y, 188, 96, 32, "#87969c", "#677f83", "#50696f");
    for (const sy of [y, y + 47]) {
      poly(
        [
          P(x, sy, 32),
          P(x + 188, sy, 32),
          P(x + 188, sy + 23, 43),
          P(x, sy + 23, 43),
        ],
        "#87999d",
      );
      poly(
        [
          P(x, sy + 23, 43),
          P(x + 188, sy + 23, 43),
          P(x + 188, sy + 46, 32),
          P(x, sy + 46, 32),
        ],
        "#a5b4ae",
      );
      for (let n = 0; n < 9; n++) {
        const dx = x + 6 + n * 20;
        poly(
          [
            P(dx, sy + 25, 42.5),
            P(dx + 16, sy + 25, 42.5),
            P(dx + 16, sy + 42, 34.5),
            P(dx, sy + 42, 34.5),
          ],
          "#375d76",
          "#7494a5",
        );
      }
    }
    for (let dx = 6; dx < 180; dx += 18)
      box(x + dx, y + 95, 13, 2, 6, "#738e97", "#375c69", "#52767c", 20);
    for (let dx = 9; dx < 175; dx += 37)
      box(x + dx, y + 96, 26, 7, 3, "#b2ab90", "#817a66", "#696354");
  }
  tag(...P(435, -195, 55), "北区高架仓", "#cedad2");

  // East intermodal sidings: sleepers, rails, flat wagons, crane and signal cabin.
  apron(562, 30, 290, 140);
  for (const [track, y] of [64, 111].entries()) {
    pad(564, y - 6, 280, 21, 0, "#303b40");
    for (let dx = 0; dx < 279; dx += 8)
      pad(564 + dx, y - 5, 3, 19, 0, "#655e54");
    for (const sy of [y, y + 9]) pad(562, sy, 284, 1.5, 1, "#afbabd");
    for (let w = 0; w < 5; w++) {
      const x = 573 + w * 49;
      box(x, y - 4, 44, 18, 3, "#62707c", "#374755", "#293947", 3);
      container(
        x + 4,
        y - 2,
        6,
        track ? "#be8973" : "#7eabaa",
        track ? "#965e50" : "#507b7c",
      );
    }
  }
  for (const sy of [48, 141]) {
    box(736, sy, 5, 5, 38, "#dbc087", "#ba965e", "#917349");
    box(762, sy, 5, 5, 38, "#dbc087", "#ba965e", "#917349");
  }
  for (const x of [736, 762])
    box(x, 45, 5, 103, 5, "#e8c684", "#c8a469", "#99794b", 38);
  box(736, 84, 30, 10, 6, "#a7b5b8", "#6c838d", "#486575", 42);
  box(793, 148, 36, 16, 12, "#a3adac", "#637e88", "#415865");
  tag(...P(680, 45, 29), "东区联运站", "#d7c6a5");

  // South quay and sheltered water. A moored feeder vessel gives the expanded
  // foreground a clear shoreline; navigation dashes stay off the vehicle roads.
  pad(-1000, 335, 2600, 1050, -5, "#193f50");
  for (let row = 0; row < 25; row++)
    for (let col = 0; col < 40; col++) {
      const x = -800 + col * 52 + ((row * 17) % 43),
        y = 342 + row * 18 + ((col * 7) % 12);
      line(P(x, y, -4), P(x + 10 + ((col * row) % 15), y, -4), "#426879", 0.8);
    }
  box(-290, 304, 1170, 32, 8, "#78858b", "#485e6a", "#3c505e", -5);
  roadY(-265, 212, 94);
  roadY(563, 212, 94);
  for (let x = -280; x < 878; x += 18) {
    pad(x, 330, 9, 4, 4, "#e2bf76");
    if (x % 36 === -28 || (x + 280) % 54 === 0)
      box(x, 335, 7, 4, 6, "#44505a", "#252e37", "#263640", -2);
  }
  const hull: Pt[] = [
    [107, 353],
    [425, 353],
    [458, 376],
    [425, 398],
    [107, 398],
    [88, 385],
    [88, 366],
  ];
  poly(
    hull.map(([x, y]) => P(x + 5, y + 5, -4)),
    "#132f40",
  );
  poly(
    hull.map(([x, y]) => P(x, y, -1)),
    "#7d514c",
  );
  for (let i = 0; i < hull.length; i++) {
    const [x, y] = hull[i],
      [nx, ny] = hull[(i + 1) % hull.length];
    poly([P(x, y), P(nx, ny), P(nx, ny, 10), P(x, y, 10)], "#405964");
  }
  poly(
    hull.map(([x, y]) => P(x, y, 10)),
    "#8d9795",
    "#c4ccbf",
  );
  for (let row = 0; row < 2; row++)
    for (let n = 0; n < 7; n++) {
      const warm = (n + row) % 3 === 0;
      container(
        161 + n * 37,
        356 + row * 18,
        10,
        warm ? "#c59075" : "#82aba7",
        warm ? "#9e6756" : "#517e80",
      );
    }
  box(106, 356, 40, 37, 18, "#d4d7cb", "#a1b7b7", "#778e94", 10);
  box(102, 354, 49, 42, 5, "#e0dfd0", "#465f6e", "#64828a", 28);
  box(118, 365, 12, 11, 11, "#c99060", "#a77953", "#866146", 33);
  line(P(97, 357, 9), P(70, 331, 3), "#b0b5aa", 1);
  line(P(446, 366, 10), P(478, 331, 3), "#b0b5aa", 1);
  tag(...P(248, 406, 0), "南区港池 · 支线泊位", "#a7d1d9");
}
