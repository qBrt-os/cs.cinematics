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
  fill: '#161d27',
  border: '#7e8ba0',
  ink: '#f6f8fc',
  fonts: ['Segoe UI', 'Arial', 'Calibri', 'Consolas', 'Georgia', 'Verdana'],
  cornerRadius: { rounded: 0.18, square: 0, circle: 0.5 },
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
      if (!this.keys.some(item => item.field === field) || !key || typeof key !== 'object' || Array.isArray(key)) return false;
      for (const [name, value] of Object.entries(key)) {
        if (name !== 'column' && name !== 'row') return false;
        const limit = name === 'column' ? this.columns : this.rows;
        if (!Number.isInteger(value) || value < 0 || value >= limit) return false;
      }
    }
    const cells = this.positionedKeys(layout).map(({ column, row }) => row * this.columns + column);
    return new Set(cells).size === cells.length;
  },
  visibleKeys({ overlayLayout, overlayKeys = [] }) {
    return this.positionedKeys(overlayLayout).filter(key => !key.option || overlayKeys.includes(key.option));
  },
  styleFor(style = {}) {
    return { idleColor: this.fill, pressedColor: '#ff0000', font: this.fonts[0], shape: 'rounded',
      idleBorderColor: this.border, pressedBorderColor: this.border,
      idleTextColor: this.ink, pressedTextColor: this.ink,
      ...style };
  },
  validStyle(style) {
    if (!style || typeof style !== 'object' || Array.isArray(style)) return false;
    const number = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
    return Object.entries(style).every(([name, value]) => {
      switch (name) {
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
    const rows = keys.map(key => key.row);
    const left = Math.min(...columns);
    const top = Math.min(...rows);
    return { left, top, columns: Math.max(...columns) - left + 1, rows: Math.max(...rows) - top + 1 };
  },
  exportGeometry(keys, width, height, style = {}) {
    const keyWidth = style.keyWidth ?? Math.round(Math.min(height / 21, width / 6));
    const outline = style.borderWidth ?? Math.max(1, Math.round(keyWidth / 30));
    const gap = Math.max(3, Math.round(keyWidth * 0.16), outline * 2 + 1);
    const padding = outline + 2;
    const bounds = this.bounds(keys);
    const even = size => 2 * Math.ceil(size / 2);
    return { ...bounds, keyWidth, gap, outline, padding,
      width: even(bounds.columns * keyWidth + (bounds.columns - 1) * gap + padding * 2),
      height: even(bounds.rows * keyWidth + (bounds.rows - 1) * gap + padding * 2) };
  },
};

if (typeof module !== 'undefined') module.exports = inputOverlay;
