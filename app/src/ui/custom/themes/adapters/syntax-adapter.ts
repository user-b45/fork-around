import { isColor, isRecord } from '../theme-validation'

// Desktop's diff renderer exposes a smaller vocabulary than TextMate.
const scopes: Record<string, string> = {
  keyword: 'keyword',
  'keyword.operator': 'operator',
  'constant.numeric': 'number',
  'constant.language': 'atom',
  'support.function': 'builtin',
  'variable.other.declaration': 'definition',
  'support.variable.property': 'property',
  'meta.preprocessor': 'meta',
  storage: 'keyword',
  comment: 'comment',
  string: 'string',
  variable: 'variable',
  'variable.other.property': 'property',
  'variable.parameter': 'alt-variable',
  constant: 'atom',
  'support.constant': 'atom',
  'support.type': 'type',
  'entity.name.type': 'type',
  'entity.name.function': 'qualifier',
  'entity.name.tag': 'tag',
  'entity.other.attribute-name': 'attribute',
  'markup.heading': 'header',
  'markup.quote': 'quote',
  'markup.underline.link': 'link',
}
export const syntaxProperties = Object.values(scopes).map(
  value => 'syntax-' + value + '-color'
)

export function syntaxColors(rules: unknown) {
  const colors: Record<string, string> = {}
  const ranks = new Map<string, number>()
  if (!Array.isArray(rules)) {
    return colors
  }
  for (const rule of rules) {
    if (
      !isRecord(rule) ||
      !isRecord(rule.settings) ||
      !isColor(rule.settings.foreground)
    ) {
      continue
    }
    for (const group of Array.isArray(rule.scope) ? rule.scope : [rule.scope]) {
      if (typeof group !== 'string') {
        continue
      }
      for (const raw of group.split(',')) {
        if (/\s/.test(raw.trim())) {
          continue
        }
        const parts = raw.trim().split('.')
        const depth = parts.length
        if (parts.length > 20) {
          continue
        }
        while (parts.length) {
          const scope = parts.join('.')
          if (Object.prototype.hasOwnProperty.call(scopes, scope)) {
            // Prefer general rules over language-specific exceptions.
            const key = 'syntax-' + scopes[scope] + '-color'
            const rank = depth - parts.length
            if (rank <= (ranks.get(key) ?? Infinity)) {
              colors[key] = rule.settings.foreground
              ranks.set(key, rank)
            }
            break
          }
          parts.pop()
        }
      }
    }
  }
  if (!colors['syntax-alt-variable-color'] && colors['syntax-property-color']) {
    colors['syntax-alt-variable-color'] = colors['syntax-property-color']
  }
  return colors
}
