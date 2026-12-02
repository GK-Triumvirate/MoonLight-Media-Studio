// Hardware panel presets matching MoonLight's ESP32 / HUB75 / Host targets,
// plus built-in `.mll` (MoonLive Layout) templates from MoonLight.

export const PANEL_PRESETS = [
  {
    id: "matrixportal-s3",
    name: "Adafruit MatrixPortal S3",
    subtitle: "esp32s3-qspi · 128×128 HUB75",
    width: 128,
    height: 128,
    fps: 15,
    format: "avi",
    storage: "flash",
  },
  {
    id: "waveshare-hub",
    name: "Waveshare RGB Matrix Hub",
    subtitle: "esp32s3-opi · 128×128 HUB75",
    width: 128,
    height: 128,
    fps: 20,
    format: "avi",
    storage: "flash",
  },
  {
    id: "esp32s3-64",
    name: "Generic ESP32-S3 (64×64)",
    subtitle: "4 MB / 8 MB flash · 64×64 panel",
    width: 64,
    height: 64,
    fps: 15,
    format: "avi",
    storage: "flash",
  },
  {
    id: "hub75-64x32",
    name: "HUB75 64×32 Panel",
    subtitle: "Single standard 64×32 matrix",
    width: 64,
    height: 32,
    fps: 20,
    format: "avi",
    storage: "flash",
  },
  {
    id: "hub75-128x64",
    name: "HUB75 128×64 Wide",
    subtitle: "Dual 64×64 or 2×1 P2/P3",
    width: 128,
    height: 64,
    fps: 15,
    format: "avi",
    storage: "flash",
  },
  {
    id: "ws2812-32x32",
    name: "32×32 LED Matrix",
    subtitle: "WS2812B / APA102 1024 LEDs",
    width: 32,
    height: 32,
    fps: 20,
    format: "gif",
    storage: "flash",
  },
  {
    id: "ws2812-16x16",
    name: "16×16 LED Matrix",
    subtitle: "WS2812B 256 LEDs",
    width: 16,
    height: 16,
    fps: 20,
    format: "gif",
    storage: "flash",
  },
  {
    id: "sd-hd-256",
    name: "SD Card High-Res (256×128)",
    subtitle: "ESP32-P4 / ESP32-S3 SD card",
    width: 256,
    height: 128,
    fps: 20,
    format: "avi",
    storage: "sd",
  },
];

export const MLL_PRESETS = [
  {
    id: "stacked128_round.mll",
    name: "stacked128_round.mll — 2× 128×64 Round HUB75 Wall",
    source: `// Two 128x64 HUB75 panels chained and stacked into a 128x128 round wall, masking outside the circle with addGap() and separating panels with nextPanel().

class Stacked128RoundLayout {
  byte swapPanels = 0; // 1 = first panel on the wire is on the bottom
  byte flipTop = 0;    // 1 = top panel is mounted upside down (180 deg)
  byte flipBottom = 1; // 1 = bottom panel is mounted upside down (U-loop)
  byte mirrorX = 0;    // 1 = mirror whole wall left to right
  byte mirrorY = 0;    // 1 = mirror whole wall top to bottom

  int dimensions() { return 2; }

  string tags() { return "💫"; }

  void defineControls() {
    addControl("swapPanels", swapPanels, 0, 1); // first panel on wire on bottom
    addControl("flipTop", flipTop, 0, 1);       // top panel rotated 180 deg
    addControl("flipBottom", flipBottom, 0, 1); // bottom panel rotated 180 deg
    addControl("mirrorX", mirrorX, 0, 1);       // mirror wall left to right
    addControl("mirrorY", mirrorY, 0, 1);       // mirror wall top to bottom
  }

  void placeLights() {
    for (int p = 0; p < 2; p = p + 1) {
      int isTop = 0;
      if (p == swapPanels) { isTop = 1; }
      int flip = flipBottom;
      int baseY = 64;
      if (isTop == 1) { flip = flipTop; baseY = 0; }
      for (int y = 0; y < 64; y = y + 1) {
        for (int x = 0; x < 128; x = x + 1) {
          int px = x;
          int py = baseY + y;
          if (flip == 1) { px = 127 - x; py = baseY + 63 - y; }
          if (mirrorX == 1) { px = 127 - px; }
          if (mirrorY == 1) { py = 127 - py; }
          int dx = px * 2 - 127;
          int dy = py * 2 - 127;
          if (dx * dx + dy * dy <= 16384) {
            addLight(px, py, 0);
          } else {
            addGap(px, py, 0);
          }
        }
      }
      nextPanel();
    }
  }
}`,
  },
  {
    id: "stacked128.mll",
    name: "stacked128.mll — 2× 128×64 Stacked HUB75 Wall",
    source: `// Two 128x64 HUB75 panels chained and stacked into a 128x128 square wall, calling nextPanel() between panels.

class Stacked128Layout {
  byte swapPanels = 0; // 1 = first panel on the wire is on the bottom
  byte flipTop = 0;    // 1 = top panel is mounted upside down (180 deg)
  byte flipBottom = 1; // 1 = bottom panel is mounted upside down (U-loop)
  byte mirrorX = 0;    // 1 = mirror whole wall left to right
  byte mirrorY = 0;    // 1 = mirror whole wall top to bottom

  int dimensions() { return 2; }

  string tags() { return "💫"; }

  void defineControls() {
    addControl("swapPanels", swapPanels, 0, 1); // first panel on wire on bottom
    addControl("flipTop", flipTop, 0, 1);       // top panel rotated 180 deg
    addControl("flipBottom", flipBottom, 0, 1); // bottom panel rotated 180 deg
    addControl("mirrorX", mirrorX, 0, 1);       // mirror wall left to right
    addControl("mirrorY", mirrorY, 0, 1);       // mirror wall top to bottom
  }

  void placeLights() {
    for (int p = 0; p < 2; p = p + 1) {
      int isTop = 0;
      if (p == swapPanels) { isTop = 1; }
      int flip = flipBottom;
      int baseY = 64;
      if (isTop == 1) { flip = flipTop; baseY = 0; }
      for (int y = 0; y < 64; y = y + 1) {
        for (int x = 0; x < 128; x = x + 1) {
          int px = x;
          int py = baseY + y;
          if (flip == 1) { px = 127 - x; py = baseY + 63 - y; }
          if (mirrorX == 1) { px = 127 - px; }
          if (mirrorY == 1) { py = 127 - py; }
          addLight(px, py, 0);
        }
      }
      nextPanel();
    }
  }
}`,
  },
  {
    id: "grid.mll",
    name: "grid.mll — Rectangular Grid",
    source: `// A grid, the layout almost every panel is.

class GridLayout {
  byte cols = 32;
  byte rows = 32;

  int dimensions() { return 2; }
  string tags() { return "💫"; }

  void defineControls() {
    addControl("cols", cols, 1, 128); // lights across
    addControl("rows", rows, 1, 128); // lights down
  }

  void placeLights() {
    for (int y = 0; y < rows; y = y + 1) {
      for (int x = 0; x < cols; x = x + 1) {
        addLight(x, y, 0);
      }
    }
  }
}`,
  },
  {
    id: "backlight.mll",
    name: "backlight.mll — TV Ambilight Perimeter",
    source: `// A backlight strand around a wall, its lights spread over the wall's edge pixels.

class BacklightLayout {
  byte wallCols = 64;
  byte wallRows = 32;
  byte top = 30;
  byte right = 15;
  byte bottom = 30;
  byte left = 15;
  int gapStart = 0;
  int gapLength = 0;
  byte startCorner = 0;
  int position = 0;
  byte reverse = 0;
  int g0 = 0;
  int gl = 0;
  int gw = 0;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("wallCols", wallCols, 2, 255); // the wall's width in pixels
    addControl("wallRows", wallRows, 2, 255); // the wall's height in pixels
    addControl("top", top, 2, 255); // strand lights along the top
    addControl("right", right, 2, 255); // strand lights along the right
    addControl("bottom", bottom, 2, 255); // strand lights along the bottom
    addControl("left", left, 2, 255); // strand lights along the left
    addControl("gapLength", gapLength, 0, 2000); // lights skipped for a TV stand
    addControl("gapStart", gapStart, 0, 2000); // where that gap begins
    addSelect("startCorner", startCorner, "TL|TR|BR|BL"); // entry corner
    addControl("position", position, 0, 2000); // strand offset
    addControl("reverse", reverse, 0, 1); // 1 reverses strand direction
  }

  int along(int i, int count, int span) {
    if (count <= 1) { return 0; }
    return i * span / (count - 1);
  }

  void emitAt(int k) {
    int j = k;
    if (j < top - 1) {
      addLight(along(j, top, wallCols - 1), 0, 0);
      return;
    }
    j = j - (top - 1);
    if (j < right - 1) {
      addLight(wallCols - 1, along(j, right, wallRows - 1), 0);
      return;
    }
    j = j - (right - 1);
    if (j < bottom - 1) {
      addLight(wallCols - 1 - along(j, bottom, wallCols - 1), wallRows - 1, 0);
      return;
    }
    j = j - (bottom - 1);
    addLight(0, wallRows - 1 - along(j, left, wallRows - 1), 0);
  }

  int perimeterAt(int i) {
    if (gw > 0) { return i + gw; }
    if (gl > 0 && i >= g0) { return i + gl; }
    return i;
  }

  int strandStart() {
    int k = 0;
    if (startCorner == 1) { k = top - 1; }
    else if (startCorner == 2) { k = top - 1 + right - 1; }
    else if (startCorner == 3) { k = top - 1 + right - 1 + bottom - 1; }
    if (gw > 0) {
      if (k < gw || k >= g0) { return 0; }
      return k - gw;
    }
    if (gl > 0 && k >= g0 + gl) { return k - gl; }
    if (gl > 0 && k >= g0) { return g0; }
    return k;
  }

  void placeLights() {
    int full = top - 1 + right - 1 + bottom - 1 + left - 1;
    g0 = mod(gapStart, full);
    gl = gapLength;
    if (gl > full - 1) { gl = full - 1; }
    gw = g0 + gl - full;
    if (gw < 0) { gw = 0; }
    int n = full - gl;
    int p = mod(position, n);
    int s = mod(strandStart() + p, n);
    if (reverse == 1) { s = mod(strandStart() - p + n, n); }
    for (int i = 0; i < n; i = i + 1) {
      if (reverse == 1) { emitAt(perimeterAt(mod(s + n - mod(i, n), n))); }
      else { emitAt(perimeterAt(mod(s + i, n))); }
    }
  }
}`,
  },
  {
    id: "sixteen-rings.mll",
    name: "sixteen-rings.mll — 16 Wall Rings",
    source: `// Sixteen rings scattered across a wall, each a circle of lights at its own spot.

class SixteenRingsLayout {
  byte ringLights = 24;
  byte radius = 5;
  byte spread = 1;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("ringLights", ringLights, 3, 255); // lights around each ring
    addControl("radius", radius, 1, 60); // how wide a ring is
    addControl("spread", spread, 1, 10); // spreads the whole arrangement out
  }

  void ring(int cx, int cy) {
    for (int i = 0; i < ringLights; i = i + 1) {
      addLight(cx * spread + scale(cos(i * turn(ringLights)), radius * 2 + 1),
               cy * spread + scale(sin(i * turn(ringLights)), radius * 2 + 1), 0);
    }
  }

  void placeLights() {
    ring(59, 23);
    ring(70, 28);
    ring(59, 10);
    ring(59, 34);
    ring(47, 17);
    ring(59, 46);
    ring(41, 5);
    ring(47, 39);
    ring(35, 17);
    ring(41, 53);
    ring(22, 10);
    ring(35, 39);
    ring(22, 23);
    ring(22, 46);
    ring(10, 28);
    ring(22, 34);
  }
}`,
  },
  {
    id: "ring.mll",
    name: "ring.mll — LED Ring",
    source: `// A circle: count lights evenly around a center, spanning 2*radius+1 cells.

class RingLayout {
  int count = 48;
  byte radius = 15;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("count", count, 3, 1000); // lights evenly around the circle
    addControl("radius", radius, 1, 127); // how wide the circle is
  }

  void placeLights() {
    for (int i = 0; i < count; i = i + 1) {
      addLight(scale(cos(i * turn(count)), radius * 2 + 1),
               scale(sin(i * turn(count)), radius * 2 + 1), 0);
    }
  }
}`,
  },
  {
    id: "rose.mll",
    name: "rose.mll — Rhodonea Curve",
    source: `// Rose: the strand traces a rhodonea curve.

class RoseLayout {
  byte petals = 3;
  byte radius = 20;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("petals", petals, 1, 8); // how many petals the curve draws
    addControl("radius", radius, 4, 60); // how far the petals reach
  }

  void placeLights() {
    for (int i = 0; i < 256; i = i + 1) {
      addLight(radius - scale(sin(i * turn(256) * petals), radius + 1)
                 + scale(cos(i * turn(256)),
                         2 * scale(sin(i * turn(256) * petals), radius + 1) + 1),
               radius - scale(sin(i * turn(256) * petals), radius + 1)
                 + scale(sin(i * turn(256)),
                         2 * scale(sin(i * turn(256) * petals), radius + 1) + 1),
               0);
    }
  }
}`,
  },
  {
    id: "se16.mll",
    name: "se16.mll — SE16 16-Strip Matrix",
    source: `// SE16: sixteen strips in a grid, wired in the pair order that board's connectors use.

class Se16Layout {
  int ledsPerPin = 16;
  byte mirrored = 0;
  byte pinsAreColumns = 0;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("ledsPerPin", ledsPerPin, 1, 256); // lights on each of the sixteen strips
    addControl("mirrored", mirrored, 0, 1); // 8 columns of two strips running opposite ways
    addControl("pinsAreColumns", pinsAreColumns, 0, 1); // swap which axis the strips run along
  }

  void strip(int column, int from, int to) {
    int dir = 1;
    if (from > to) { dir = 0 - 1; }
    int y = from;
    for (int n = 0; n < ledsPerPin; n = n + 1) {
      if (pinsAreColumns == 1) { addLight(column, y, 0); } else { addLight(y, column, 0); }
      y = y + dir;
    }
  }

  void placeLights() {
    if (mirrored == 1) {
      for (int n = 0; n < 8; n = n + 1) {
        int c = 7 - n;
        strip(c, ledsPerPin, ledsPerPin * 2 - 1);
        strip(c, ledsPerPin - 1, 0);
      }
    } else {
      for (int n = 0; n < 8; n = n + 1) {
        int p = 7 - n;
        strip(p * 2, 0, ledsPerPin - 1);
        strip(p * 2 + 1, 0, ledsPerPin - 1);
      }
    }
  }
}`,
  },
  {
    id: "lightcrafter16.mll",
    name: "lightcrafter16.mll — LightCrafter 16",
    source: `// LightCrafter16: eight columns down, then the same eight back up, one continuous run.

class LightCrafter16Layout {
  int ledsPerPin = 16;
  byte pinsAreColumns = 0;

  int dimensions() { return 2; }

  void defineControls() {
    addControl("ledsPerPin", ledsPerPin, 1, 256); // lights on each of the sixteen strips
    addControl("pinsAreColumns", pinsAreColumns, 0, 1); // swap which axis the strips run along
  }

  void strip(int column, int from, int to) {
    int dir = 1;
    if (from > to) { dir = 0 - 1; }
    int y = from;
    for (int n = 0; n < ledsPerPin; n = n + 1) {
      if (pinsAreColumns == 1) { addLight(column, y, 0); } else { addLight(y, column, 0); }
      y = y + dir;
    }
  }

  void placeLights() {
    for (int c = 0; c < 8; c = c + 1) { strip(c, ledsPerPin - 1, 0); }
    for (int n = 0; n < 8; n = n + 1) {
      int c = 7 - n;
      strip(c, ledsPerPin, ledsPerPin * 2 - 1);
    }
  }
}`,
  },
];
