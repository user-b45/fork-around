import { isRecord } from '../theme-validation'

// Support both classic Base16 schemes and the nested palette used by tinted themes.
// Emit workbench tokens so UI colors go through the same adapter as VS Code.
export function base16Definition(data: Record<string, unknown>) {
  const palette = isRecord(data.palette) ? data.palette : data
  if (!Object.prototype.hasOwnProperty.call(palette, 'base00')) {
    return undefined
  }

  const slots = Array.from({ length: 16 }, (_, index) => {
    const key = 'base0' + index.toString(16).toUpperCase()
    const raw = palette[key] ?? palette[key.toLowerCase()]
    if (typeof raw !== 'string' || !/^#?[0-9a-f]{6}$/i.test(raw)) {
      throw new Error('Expected a six-digit Base16 color for ' + key + '.')
    }
    return '#' + raw.replace(/^#/, '')
  })
  const [
    bg,
    panel,
    selection,
    comment,
    muted,
    fg,
    bright,
    highlight,
    variable,
    numberColor,
    type,
    stringColor,
    escape,
    fn,
    keyword,
    special,
  ] = slots
  const colors = {
    'editor.background': bg,
    'editor.foreground': fg,
    'editorLineNumber.foreground': muted,
    'editorLineNumber.activeForeground': bright,
    'editor.selectionBackground': selection,
    'editorGutter.addedBackground': stringColor,
    'editorGutter.deletedBackground': variable,
    'diffEditor.insertedLineBackground': stringColor + '10',
    'diffEditor.removedLineBackground': variable + '16',
    'diffEditorGutter.insertedLineBackground': stringColor + '20',
    'diffEditorGutter.removedLineBackground': variable + '28',
    foreground: fg,
    descriptionForeground: muted,
    focusBorder: stringColor,
    'textLink.foreground': stringColor,
    'textLink.activeForeground': highlight,
    'sideBar.background': panel,
    'sideBar.foreground': fg,
    'sideBar.border': selection,
    'panel.border': selection,
    'titleBar.activeBackground': panel,
    'titleBar.activeForeground': fg,
    'titleBar.inactiveForeground': muted,
    'tab.activeBackground': bg,
    'tab.activeForeground': highlight,
    'tab.activeBorder': stringColor,
    'tab.inactiveBackground': panel,
    'tab.inactiveForeground': muted,
    'tab.hoverBackground': selection,
    'toolbar.hoverBackground': selection,
    'list.activeSelectionBackground': selection,
    'list.activeSelectionForeground': highlight,
    'list.inactiveSelectionBackground': selection,
    'list.inactiveSelectionForeground': fg,
    'list.hoverBackground': selection,
    'list.hoverForeground': fg,
    'input.background': bg,
    'input.foreground': fg,
    'input.border': comment,
    'input.placeholderForeground': muted,
    'dropdown.background': panel,
    'dropdown.foreground': fg,
    'dropdown.border': comment,
    'menu.separatorBackground': comment,
    'menubar.selectionBackground': selection,
    'menubar.selectionForeground': highlight,
    'button.background': stringColor,
    'button.foreground': bg,
    'button.hoverBackground': highlight,
    'button.secondaryBackground': selection,
    'button.secondaryForeground': fg,
    'button.secondaryHoverBackground': comment,
    'button.border': comment,
    'scrollbarSlider.background': muted + '55',
    'scrollbarSlider.hoverBackground': muted + '99',
    'gitDecoration.addedResourceForeground': stringColor,
    'gitDecoration.deletedResourceForeground': variable,
    'gitDecoration.modifiedResourceForeground': type,
    'gitDecoration.renamedResourceForeground': escape,
    'gitDecoration.conflictingResourceForeground': numberColor,
  }
  const syntax = {
    'syntax-comment-color': comment,
    'syntax-variable-color': variable,
    'syntax-alt-variable-color': variable,
    'syntax-property-color': variable,
    'syntax-atom-color': numberColor,
    'syntax-number-color': numberColor,
    'syntax-type-color': type,
    'syntax-string-color': stringColor,
    'syntax-quote-color': escape,
    'syntax-qualifier-color': fn,
    'syntax-definition-color': fn,
    'syntax-builtin-color': fn,
    'syntax-keyword-color': keyword,
    'syntax-operator-color': fg,
    'syntax-tag-color': variable,
    'syntax-attribute-color': type,
    'syntax-link-color': escape,
    'syntax-header-color': fn,
    'syntax-meta-color': special,
  }
  return { name: data.name ?? data.scheme, colors, syntax }
}
