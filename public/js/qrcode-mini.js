// 零外部依赖 ISO/IEC 18004 标准二维码生成模块（支持 UTF-8 字节模式，ECC Level L，Version 1~8）
// 用于生成 100% 离线可用、手机微信/相机可直接识别的「商户入驻邀请码」与「商户线上展览名片码」

const VERSIONS = [
  null,
  { total: 26, ecPerBlock: 7, blocks: 1, align: [] },
  { total: 44, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { total: 70, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { total: 100, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { total: 134, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { total: 172, ecPerBlock: 18, blocks: 2, align: [6, 34] },
  { total: 196, ecPerBlock: 20, blocks: 2, align: [6, 22, 38], vInfo: 0x07c94 },
  { total: 242, ecPerBlock: 24, blocks: 2, align: [6, 24, 42], vInfo: 0x085bc },
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, degree) {
  const gen = rsGeneratorPoly(degree);
  const rem = new Uint8Array(degree);
  for (const byte of data) {
    const lead = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[degree - 1] = 0;
    for (let j = 0; j < degree; j++) {
      rem[j] ^= gfMul(gen[j + 1], lead);
    }
  }
  return rem;
}

function calcFormatBits(mask) {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function maskTest(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
    default: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
  }
}

function penaltyScore(grid, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runLen = 1;
      }
    }
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  return score;
}

export function encodeQRMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 1;
  while (ver < VERSIONS.length) {
    const info = VERSIONS[ver];
    const dataCap = info.total - info.ecPerBlock * info.blocks;
    if (bytes.length + 2 <= dataCap) break;
    ver++;
  }
  if (ver >= VERSIONS.length) {
    throw new Error("二维码内容过长");
  }

  const info = VERSIONS[ver];
  const dataCap = info.total - info.ecPerBlock * info.blocks;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = dataCap * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(dataCap);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }
  for (let i = bits.length / 8, p = 0; i < dataCap; i++, p ^= 1) {
    dataBytes[i] = p === 0 ? 0xec : 0x11;
  }

  // 分块计算 Reed-Solomon 并交织
  const blockDataLen = dataCap / info.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < info.blocks; b++) {
    const slice = dataBytes.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, info.ecPerBlock));
  }

  const finalBytes = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < info.blocks; b++) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < info.ecPerBlock; i++) {
    for (let b = 0; b < info.blocks; b++) finalBytes.push(ecBlocks[b][i]);
  }

  const size = ver * 4 + 17;
  const base = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (topR, leftC) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(topR + dr, leftC + dc, inOuter && (onRing || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  for (const ar of info.align) {
    for (const ac of info.align) {
      if (
        (ar < 9 && ac < 9) ||
        (ar < 9 && ac > size - 10) ||
        (ar > size - 10 && ac < 9)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // 预留格式区与暗模块
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true); // Dark module

  if (info.vInfo) {
    for (let i = 0; i < 18; i++) {
      const bit = ((info.vInfo >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // 写入数据位（双列蛇形）
  let bitIdx = 0;
  const totalBits = finalBytes.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((finalBytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        base[r][c] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }

  const applyFormat = (grid, mask) => {
    const fmt = calcFormatBits(mask);
    const tlCoords = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      const bit = ((fmt >>> (14 - i)) & 1);
      const [r, c] = tlCoords[i];
      grid[r][c] = bit;
    }
    for (let i = 0; i < 7; i++) {
      grid[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
    }
    for (let i = 0; i < 8; i++) {
      grid[8][size - 8 + i] = (fmt >>> (7 - i)) & 1;
    }
  };

  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row, r) =>
      Uint8Array.from(row, (val, c) =>
        isFunc[r][c] ? val : val ^ (maskTest(mask, r, c) ? 1 : 0)
      )
    );
    applyFormat(candidate, mask);
    const sc = penaltyScore(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
    }
  }

  return { matrix: bestGrid, size };
}

export function drawQRToCanvas(canvas, text, options = {}) {
  const {
    pixelSize = 220,
    margin = 3,
    darkColor = "#223329",
    lightColor = "#ffffff",
  } = options;
  const { matrix, size } = encodeQRMatrix(text);
  const totalCells = size + margin * 2;
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, pixelSize, pixelSize);

  const cell = pixelSize / totalCells;
  ctx.fillStyle = darkColor;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        const x = Math.floor((c + margin) * cell);
        const y = Math.floor((r + margin) * cell);
        const w = Math.ceil((c + margin + 1) * cell) - x;
        const h = Math.ceil((r + margin + 1) * cell) - y;
        ctx.fillRect(x, y, w, h);
      }
    }
  }
  return canvas;
}
