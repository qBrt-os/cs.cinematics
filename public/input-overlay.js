const colorPattern = /^#[0-9a-f]{6}$/i;

const inputOverlay = {
  columns: 9,
  rows: 6,
  keys: [
    { field: 'FIRE', label: 'M1', column: 0, row: 0 },
    { field: 'FORWARD', label: 'W', column: 1, row: 0 },
    { field: 'RIGHTCLICK', label: 'M2', column: 2, row: 0 },
    { field: 'LEFT', label: 'A', column: 0, row: 1 },
    { field: 'BACK', label: 'S', column: 1, row: 1 },
    { field: 'RIGHT', label: 'D', column: 2, row: 1 },
    { field: 'usercmd_buttonstate_1', label: 'SHIFT', column: 0, row: 2, option: 'shift' },
    { field: 'DUCK', label: 'CTRL', column: 1, row: 2, option: 'ctrl' },
    { field: 'JUMP', label: 'SPACE', column: 2, row: 2, option: 'space' },
  ],
  fonts: ['Segoe UI', 'Arial', 'Calibri', 'Consolas', 'Georgia', 'Verdana'],
  cornerRadius: { rounded: 0.18, square: 0, circle: 0.5 },
  symbols: {
    shift: 'M 50 17 L 85 54 66 54 66 82 34 82 34 54 15 54 50 17',
    ctrl: 'M 17 60 L 50 26 83 60 75 68 50 43 25 68 17 60',
    space: 'M 15 42 L 25 42 25 57 75 57 75 42 85 42 85 67 15 67 15 42',
  },
  mouseParts(left, right, style) {
    const idle = this.appearance(style, false);
    return [
      { path: 'M 0 72 L 100 72 100 110 C 100 177 0 177 0 110 L 0 72', ...idle },
      { path: 'M 0 72 L 0 50 C 0 22 22 0 50 0 L 50 72 0 72', ...this.appearance(style, left) },
      { path: 'M 50 0 C 78 0 100 22 100 50 L 100 72 50 72 50 0', ...this.appearance(style, right) },
      { path: 'M 44 28 C 44 20 56 20 56 28 L 56 48 C 56 56 44 56 44 48 L 44 28', fill: idle.text },
    ];
  },
  velocityParts(width, trail, style) {
    const parts = [];
    const line = style.idleTextColor;
    const radius = 100 * this.cornerRadius[style.shape];
    const inset = Math.round(radius * 0.45);
    const start = Math.max(14, radius / 2);
    const end = width - 114;
    const y = speed => 85 - Math.min(speed, 250) * 0.28;
    const dot = (x, y, r, fill) => parts.push({ fill, path:
      `M ${x-r} ${y} C ${x-r} ${y-r*1.33} ${x+r} ${y-r*1.33} ${x+r} ${y} C ${x+r} ${y+r*1.33} ${x-r} ${y+r*1.33} ${x-r} ${y}` });
    parts.push({ fill: style.idleColor, border: style.idleBorderColor,
      path: `M ${radius} 0 L ${width-radius} 0 C ${width-inset} 0 ${width} ${inset} ${width} ${radius} ` +
        `L ${width} ${100-radius} C ${width} ${100-inset} ${width-inset} 100 ${width-radius} 100 ` +
        `L ${radius} 100 C ${inset} 100 0 ${100-inset} 0 ${100-radius} L 0 ${radius} C 0 ${inset} ${inset} 0 ${radius} 0` });
    const dashes = [];
    for (let right = end; right > start; right -= 15) {
      const index = Math.round((right - start) / (end - start) * (trail.length - 1));
      if (trail[index].limit === undefined) continue;
      const guide = Math.round(y(trail[index].limit));
      const x = Math.max(start, right - 9);
      dashes.push(`M ${x} ${guide} L ${right} ${guide} ${right} ${guide+2} ${x} ${guide+2}`);
    }
    if (trail.at(-1).limit !== undefined) parts.push({ fill: style.idleBorderColor, path: dashes.join(' ') });
    const points = trail.map(({ speed }, i) => [Math.round(start + (end - start) * i / (trail.length - 1)), Math.round(y(speed))]);
    const upper = points.map(([x, y]) => x + ' ' + (y - 3));
    const lower = points.map(([x, y]) => x + ' ' + (y + 3)).reverse();
    parts.push({ fill: line, path: 'M ' + upper[0] + ' L ' + upper.slice(1).concat(lower).join(' ') });
    trail.forEach(({ speed, shot, limit }, i) => {
      if (i === trail.length - 1) dot(...points[i], 7, '#ffffff');
      else if (shot) dot(...points[i], 7, speed <= limit ? '#56caff' : '#ff655c');
    });
    return parts;
  },
  positionedKeys(layout = {}) {
    const left = Math.floor((this.columns - 3) / 2);
    const top = Math.floor((this.rows - 2) / 2);
    return this.keys.map(key => {
      const { column = key.column + left, row = key.row + top } = layout[key.field] ?? {};
      return { ...key, column, row };
    });
  },
  validLayout(layout) {
    if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return false;
    for (const [field, key] of Object.entries(layout)) {
      if (field !== 'MOUSE' && !this.keys.some(item => item.field === field)) return false;
      if (!key || typeof key !== 'object' || Array.isArray(key)) return false;
      for (const [name, value] of Object.entries(key)) {
        if (name !== 'column' && name !== 'row') return false;
        const limit = name === 'column' ? this.columns : this.rows - (field === 'MOUSE' ? 1 : 0);
        if (!Number.isInteger(value) || value < 0 || value >= limit) return false;
      }
    }
    const cells = this.positionedKeys(layout).map(({ column, row }) => row * this.columns + column);
    return new Set(cells).size === cells.length;
  },
  visibleKeys({ overlayLayout, overlayKeys = [], overlayStyle }) {
    let keys = this.positionedKeys(overlayLayout).filter(key => !key.option || overlayKeys.includes(key.option));
    if (!this.styleFor(overlayStyle).mouseIcon) return keys;
    keys = keys.filter(key => key.field !== 'FIRE' && key.field !== 'RIGHTCLICK');
    const mouse = { field: 'MOUSE', label: 'Mouse', column: 6, row: 2, ...overlayLayout?.MOUSE };
    const free = (column, row) => !keys.some(key => key.column === column && (key.row === row || key.row === row + 1));
    // A saved layout or newly enabled extra key may occupy the mouse slot.
    if (!free(mouse.column, mouse.row)) {
      mouse.column = this.columns - 1;
      while (!free(mouse.column, mouse.row)) mouse.column--;
    }
    return [...keys, mouse];
  },
  styleFor(style = {}) {
    return { idleColor: 'transparent', pressedColor: '#ca0000', font: this.fonts[0], shape: 'square',
      idleBorderColor: '#ffffff', pressedBorderColor: '#ffffff',
      idleTextColor: '#ffffff', pressedTextColor: '#ffffff',
      mouseIcon: true, keyIcons: false, velocityGraph: true,
      ...style };
  },
  validStyle(style) {
    if (!style || typeof style !== 'object' || Array.isArray(style)) return false;
    const number = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    return Object.entries(style).every(([name, value]) => {
      switch (name) {
        case 'mouseIcon': case 'keyIcons': case 'velocityGraph': return typeof value === 'boolean';
        case 'embedX': case 'embedY': return Number.isFinite(value) && value >= 0 && value <= 100;
        case 'embedScale': return number(value, 25, 300);
        case 'idleColor': case 'pressedColor': return value === 'transparent' || (typeof value === 'string' && colorPattern.test(value));
        case 'idleBorderColor': case 'pressedBorderColor': case 'idleTextColor': case 'pressedTextColor':
          return typeof value === 'string' && colorPattern.test(value);
        case 'font': return this.fonts.includes(value);
        case 'shape': return typeof value === 'string' && Object.hasOwn(this.cornerRadius, value);
        case 'borderWidth': return number(value, 0, 24);
        case 'keyWidth': return number(value, 24, 512);
        case 'quality': return number(value, 0, 51);
        default: return false;
      }
    });
  },
  appearance(style, pressed) {
    return pressed ? { fill: style.pressedColor, border: style.pressedBorderColor, text: style.pressedTextColor }
      : { fill: style.idleColor, border: style.idleBorderColor, text: style.idleTextColor };
  },
  bounds(keys) {
    const columns = keys.map(key => key.column);
    const rows = keys.flatMap(key => key.field === 'MOUSE' ? [key.row, key.row + 1] : [key.row]);
    const left = Math.min(...columns);
    const top = Math.min(...rows);
    return { left, top, columns: Math.max(...columns) - left + 1, rows: Math.max(...rows) - top + 1 };
  },
  placement({ width, height, force16x9, overlayStyle = {} }, geometry) {
    const { embedX = 3, embedY = 97, embedScale = 100 } = overlayStyle;
    // Author in playback coordinates. libass maps this canvas to the stored frame.
    const aspect = force16x9 ? 16 / 9 : width / height;
    const h = Math.ceil(Math.max(height * 100 / embedScale, geometry.height, geometry.width / aspect));
    const w = Math.round(h * aspect);
    return { width: w, height: h, x: Math.round((w - geometry.width) * embedX / 100),
      y: Math.round((h - geometry.height) * embedY / 100) };
  },
  exportGeometry(keys, width, height, appearance) {
    const style = this.styleFor(appearance);
    const keyWidth = style.keyWidth ?? Math.round(Math.min(height / 21, width / 6));
    const outline = style.borderWidth ?? Math.max(1, Math.round(keyWidth / 30));
    const gap = Math.max(3, Math.round(keyWidth * 0.16), outline * 2 + 1);
    const padding = outline + 2;
    const bounds = this.bounds(keys);
    if (style.velocityGraph && bounds.columns < 2) {
      bounds.columns = 2;
      bounds.left = Math.min(bounds.left, this.columns - 2);
    }
    const even = size => 2 * Math.ceil(size / 2);
    const contentWidth = bounds.columns * keyWidth + (bounds.columns - 1) * gap;
    const keyHeight = bounds.rows * keyWidth + (bounds.rows - 1) * gap;
    const graphTop = padding + keyHeight + gap;
    return { ...bounds, keyWidth, gap, outline, padding, contentWidth, graphTop,
      width: even(contentWidth + padding * 2),
      height: even((style.velocityGraph ? graphTop + keyWidth : padding + keyHeight) + padding) };
  },
};

if (typeof module !== 'undefined') module.exports = inputOverlay;
