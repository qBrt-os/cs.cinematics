const inputOverlay = {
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
  pressedInk(accent) {
    const [r, g, b] = accent.slice(1).match(/../g).map(hex => {
      const channel = parseInt(hex, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? '#10151d' : this.ink;
  },
};

if (typeof module !== 'undefined') module.exports = inputOverlay;
