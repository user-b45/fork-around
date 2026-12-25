import { Colors, ITheme } from '../theme-types'

// All inputs have already passed the importer's hex-only validation.
function rgba(color: string) {
  const digits = color.slice(1)
  const hex = digits.length <= 4 ? [...digits].map(c => c + c).join('') : digits
  return [0, 2, 4, 6].map(i => parseInt(hex.slice(i, i + 2) || 'ff', 16))
}

function mix(background: string, foreground: string, weight?: number) {
  const bg = rgba(background)
  const fg = rgba(foreground)
  const amount = weight ?? fg[3] / 255
  return (
    '#' +
    bg
      .slice(0, 3)
      .map((v, i) =>
        Math.round(v + (fg[i] - v) * amount)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}

function luminance(color: string) {
  const [r, g, b] = rgba(color).map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(background: string, foreground: string) {
  const a = luminance(background) + 0.05
  const b = luminance(mix(background, foreground)) + 0.05
  return Math.max(a, b) / Math.min(a, b)
}

// Preserve the theme hue and only lift faint labels as far as needed.
function readable(bg: string, color: string, minimum = 4.5) {
  if (contrast(bg, color) >= minimum) {
    return color
  }
  const target = luminance(bg) > 0.179 ? '#000' : '#fff'
  const start = mix(bg, color)
  let low = 0
  let high = 1
  for (let i = 0; i < 8; i++) {
    const mid = (low + high) / 2
    if (contrast(bg, mix(start, target, mid)) >= minimum) {
      high = mid
    } else {
      low = mid
    }
  }
  return mix(start, target, high)
}

// Keep Git's meaning consistent even in monochrome themes. Blend GitHub's
// green and red against the imported surfaces before checking text contrast.
// Retain the original imported values in storage.
export function importedColors(theme: ITheme): Colors {
  const source = theme.colors
  const bg = source['background-color']
  const dark = bg ? luminance(bg) < 0.179 : theme.base === 'dark'
  const overrides: Record<string, string> = {}
  for (const kind of ['add', 'delete']) {
    const added = kind === 'add'
    const tint = added
      ? dark
        ? '#3fb950'
        : '#1a7f37'
      : dark
      ? '#f85149'
      : '#cf222e'
    const prefix = 'diff-' + kind + '-'
    overrides[added ? 'color-new' : 'color-deleted'] = tint
    overrides[prefix + 'gutter-color'] = tint
    overrides[prefix + 'background-color'] = tint + (dark ? '38' : '28')
    overrides[prefix + 'gutter-background-color'] = tint + (dark ? '48' : '35')
    overrides[prefix + 'inner-background-color'] = tint + '4d'
  }
  return desktopColors({ ...source, ...overrides }, theme.format)
}

// Resolve at application time so libraries saved by earlier versions benefit too.
// Desktop paints the split gutter twice, unlike a VS Code selection overlay.
export function desktopColors(
  source: Colors,
  _format?: ITheme['format']
): Colors {
  const bg = source['background-color']
  const fg = source['diff-text-color'] ?? source['text-color']
  if (!bg || !fg) {
    return source
  }
  const colors: Record<string, string> = { ...source }
  const sidebar = mix(bg, source['custom-sidebar-bg'] ?? bg)
  const primary = source['text-color'] ?? fg
  const secondary =
    source['text-secondary-color'] ?? mix(sidebar, primary, 0.72)
  colors['custom-sidebar-fg'] = readable(
    sidebar,
    source['custom-sidebar-fg'] ?? primary
  )
  // Desktop uses the same variables for labels and icons in several surfaces.
  const toolbar = mix(bg, source['toolbar-background-color'] ?? sidebar)
  const input = mix(sidebar, source['custom-input-bg'] ?? sidebar)
  const surfacesByToken: Record<string, string> = {
    'text-color': bg,
    'custom-sidebar-heading': sidebar,
    'toolbar-text-color': toolbar,
    'toolbar-text-secondary-color': toolbar,
    'toolbar-button-color': toolbar,
    'toolbar-button-secondary-color': toolbar,
    'app-menu-button-color': toolbar,
    'custom-tab-fg': mix(toolbar, source['custom-tab-bg'] ?? toolbar),
    'custom-tab-inactive-fg': mix(
      toolbar,
      source['custom-tab-inactive-bg'] ?? toolbar
    ),
    'custom-input-fg': input,
    'box-placeholder-color': input,
    'secondary-button-text-color': mix(
      sidebar,
      source['secondary-button-background'] ?? sidebar
    ),
  }
  for (const [key, surface] of Object.entries(surfacesByToken)) {
    if (source[key]) {
      colors[key] = readable(surface, source[key])
    }
  }
  for (const kind of ['new', 'modified', 'deleted', 'renamed', 'conflicted']) {
    const key = 'color-' + kind
    if (source[key]) {
      colors[key] = readable(sidebar, source[key])
    }
  }
  for (const state of ['selected', 'selected-active', 'hover']) {
    const background = source['box-' + state + '-background-color']
    if (!background) {
      continue
    }
    const key = 'box-' + state + '-text-color'
    colors[key] = readable(mix(sidebar, background), source[key] ?? primary)
  }
  const gutter = mix(bg, source['diff-gutter-background-color'] ?? bg)
  const lineNumber = source['diff-line-number-color'] ?? secondary
  const selection = mix(
    gutter,
    source['diff-selected-background-color'] ?? mix(gutter, fg, 0.18)
  )
  const accent = readable(
    bg,
    source['tab-bar-active-color'] ?? source['focus-color'] ?? fg,
    3
  )
  colors['tab-bar-active-color'] = accent
  colors['focus-color'] = readable(bg, source['focus-color'] ?? accent, 3)
  colors['diff-gutter-background-color'] = gutter
  colors['diff-selected-background-color'] = selection
  colors['diff-selected-text-color'] = readable(
    selection,
    source['diff-selected-text-color'] ?? fg
  )
  colors['diff-selected-border-color'] = selection
  colors['diff-selected-gutter-color'] = accent
  // Native gutter hover rules otherwise retain Desktop's blue, red and green.
  for (const kind of ['', 'add-', 'delete-']) {
    const prefix = 'diff-' + kind
    const marker = source[prefix + 'gutter-color'] ?? accent
    const hover = mix(gutter, marker, 0.26)
    colors[prefix + 'hover-background-color'] = hover
    colors[prefix + 'hover-border-color'] = marker
    colors[prefix + 'hover-gutter-color'] = marker
    colors[prefix + 'hover-text-color'] = readable(hover, fg)
  }
  const border =
    source['diff-border-color'] ??
    source['box-border-color'] ??
    mix(bg, fg, 0.14)
  colors['diff-border-color'] = border
  colors['diff-gutter-color'] = border
  const hunk = mix(bg, fg, 0.06)
  colors['diff-hunk-background-color'] = hunk
  colors['diff-hunk-gutter-background-color'] = hunk
  colors['diff-hunk-border-color'] = border
  colors['diff-hunk-gutter-color'] = border
  colors['diff-hunk-text-color'] = readable(hunk, secondary)
  const surfaces = [gutter]
  for (const kind of ['add', 'delete']) {
    const prefix = 'diff-' + kind + '-'
    const line = source[prefix + 'background-color']
    const inner = source[prefix + 'inner-background-color']
    const marker =
      source[prefix + 'gutter-color'] ??
      source[kind === 'add' ? 'color-new' : 'color-deleted']
    if (!line && !inner && !marker) {
      continue
    }
    // A theme can intentionally share its text and whole-line overlay.
    const tint = marker ?? inner ?? line
    const row = line ? mix(bg, line) : mix(bg, tint, 0.12)
    const side = source[prefix + 'gutter-background-color']
    const margin = side ? mix(gutter, side) : mix(gutter, tint, 0.18)
    surfaces.push(margin)
    colors[prefix + 'background-color'] = row
    colors[prefix + 'gutter-background-color'] = margin
    colors[prefix + 'border-color'] = mix(margin, tint, 0.25)
    colors[prefix + 'gutter-color'] = mix(margin, tint, 0.6)
    colors[prefix + 'text-color'] = readable(row, fg)
    if (!inner) {
      colors[prefix + 'inner-background-color'] = mix(row, tint, 0.22)
    }
  }
  // Use the least favorable surface for the final text polarity. Choosing
  // based on the original translucent foreground can miss a brighter gutter.
  const dark = luminance(bg) < 0.179
  const worst = (items: string[]) =>
    items.reduce((a, b) => (luminance(a) > luminance(b) === dark ? a : b))
  colors['diff-line-number-color'] = readable(worst(surfaces), lineNumber)
  const codeBg = worst([
    bg,
    colors['diff-add-background-color'] ?? bg,
    colors['diff-delete-background-color'] ?? bg,
  ])
  colors['diff-text-color'] = readable(codeBg, fg)
  for (const [kind, token] of [
    ['add', 'color-new'],
    ['delete', 'color-deleted'],
  ]) {
    const marker = colors[token]
    const surface = colors['diff-' + kind + '-background-color']
    if (marker && surface && contrast(surface, marker) < 4.5) {
      colors['diff-' + kind + '-marker-color'] = readable(surface, marker)
    }
  }
  colors['text-secondary-color'] = readable(worst([bg, sidebar]), secondary)
  for (const name of Object.keys(source)) {
    if (name.startsWith('syntax-')) {
      colors[name] = readable(codeBg, source[name])
    }
  }
  if (source['box-hover-background-color']) {
    colors['list-item-hover-background-color'] =
      source['box-hover-background-color']
  }
  return colors
}
